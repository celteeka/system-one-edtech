/** CLI: run tasks for each (model, item) and write results.jsonl + manifest.json.
 *
 * Usage:
 *     npm run benchmark -- --models clef,clef-flash,clairic,clairic-flash,glm \
 *         --data data/core.jsonl --run-id core --max-calls 50
 *
 * To resume a crashed run without re-spending calls:
 *     npm run benchmark -- --append --models clairic,glm --run-id core \
 *         --max-calls 17 --calls-already 13
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execSync } from "node:child_process";
import { parseArgs, printUsage, isMain, type ArgDef } from "./cli.ts";
import { ApiError, BudgetExceeded, CallBudget, FireworksClient, WorkersAIClient } from "./client.ts";
import { loadEnv, requireEnv } from "./config.ts";
import { loadItems, tasksForItem, type Item } from "./dataset.ts";
import { makeTaskResult, type TaskResult } from "./models/base.ts";
import { buildRegistry, GLM_MODELS, STRICT_MODELS, WORKERS_MODELS } from "./models/index.ts";
import { pyDumps } from "./pyjson.ts";
import { PyRandom } from "./pyrandom.ts";

export const DEFAULT_MODELS = "clef,clef-flash,clairic,clairic-flash,glm,strict";
// has_answer gold is derived (see Item.has_answer_gold), not stored in the JSONL
const GOLD_FIELD: Record<string, (item: Item) => unknown> = {
  route: (item) => item.gold_route,
  has_answer: (item) => item.has_answer_gold,
  extract: (item) => item.gold_value,
  grade: (item) => item.gold_grade,
};

export function gitCommit(): string {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

export interface SelectOptions {
  ids?: string[] | null;
  sampleN?: number | null;
  seed?: number | null;
}

/** Subset selection for side tests. Pure and deterministic.
 *
 * - ids: keep exactly those item ids (dataset order); unknown ids error.
 * - sampleN: stratified by gold_route, proportionally allocated (largest
 *   remainder), drawn with a seeded RNG, then shuffled.
 */
export function selectItems(items: readonly Item[], options: SelectOptions = {}): Item[] {
  const { ids, sampleN, seed } = options;
  if (ids != null && sampleN != null) {
    throw new Error("use either --ids-file or --sample, not both");
  }
  if (ids != null) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new Error(`unknown item ids (first 5): ${missing.slice(0, 5).join(", ")}`);
    }
    const idSet = new Set(ids);
    return items.filter((item) => idSet.has(item.id));
  }
  if (sampleN != null) {
    if (sampleN <= 0) throw new Error("--sample must be positive");
    if (sampleN > items.length) {
      throw new Error(`--sample ${sampleN} exceeds the ${items.length} items loaded`);
    }
    const rng = new PyRandom(seed ?? 0);
    const groups = new Map<string, Item[]>();
    for (const item of items) {
      let group = groups.get(item.gold_route);
      if (!group) {
        group = [];
        groups.set(item.gold_route, group);
      }
      group.push(item);
    }
    const total = items.length;
    const raw = new Map<string, number>();
    for (const [route, group] of groups) raw.set(route, (sampleN * group.length) / total);
    const quotas = new Map<string, number>();
    for (const [route, quota] of raw) quotas.set(route, Math.floor(quota));
    let quotaSum = 0;
    for (const q of quotas.values()) quotaSum += q;
    const remainder = sampleN - quotaSum;
    const byRemainder = [...raw.keys()].sort((a, b) => raw.get(b)! - quotas.get(b)! - (raw.get(a)! - quotas.get(a)!));
    for (const route of byRemainder.slice(0, remainder)) {
      quotas.set(route, quotas.get(route)! + 1);
    }
    for (const [route, quota] of quotas) {
      if (quota > (groups.get(route)?.length ?? 0)) {
        throw new Error(`quota overflow for route ${route}`);
      }
    }
    const selected: Item[] = [];
    for (const route of [...groups.keys()].sort()) {
      selected.push(...rng.sample(groups.get(route)!, quotas.get(route) ?? 0));
    }
    rng.shuffle(selected);
    return selected;
  }
  return [...items];
}

const RUN_ARG_DEFS: ArgDef[] = [
  { name: "--models", type: "string", default: DEFAULT_MODELS, help: "comma-separated adapter names (default: clef,clef-flash,clairic,clairic-flash,glm)" },
  { name: "--data", type: "string", default: "data/smoke.jsonl", help: "dataset JSONL" },
  { name: "--out", type: "string", default: null, help: "results folder; default results/<run-id>" },
  { name: "--run-id", type: "string", default: null, help: "run id" },
  { name: "--ids-file", type: "string", default: null, help: "run only the item ids in this file (one per line)" },
  { name: "--sample", type: "int", default: null, help: "run a random subset of N items, stratified by gold route" },
  { name: "--seed", type: "int", default: 0, help: "seed for --sample (default 0)" },
  { name: "--max-calls", type: "int", default: 50, help: "hard budget guard: stop this invocation at this many API calls, counted across all providers" },
  { name: "--glm-provider", type: "string", default: "fireworks", choices: ["fireworks", "workers"], help: "transport for the glm/glm-logprobs baseline: fireworks (default) or workers" },
  { name: "--append", type: "boolean", default: false, help: "append to an existing results folder, skipping (model, item) pairs already complete" },
  { name: "--calls-already", type: "int", default: 0, help: "API calls already spent on this run before a crash; added to the manifest total" },
];

export async function main(argv: string[]): Promise<number> {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(argv, RUN_ARG_DEFS);
  } catch (exc) {
    printUsage(RUN_ARG_DEFS);
    console.error((exc as Error).message);
    return 2;
  }
  loadEnv();

  const modelNames = (args["--models"] as string)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const known = new Set<string>([...WORKERS_MODELS, ...GLM_MODELS, ...STRICT_MODELS]);
  const unknown = modelNames.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    console.error(`Unknown models: ${unknown}; available: ${[...known].sort()}`);
    return 2;
  }

  // Only require the credentials of the providers actually in use.
  const maxCalls = args["--max-calls"] as number;
  const budget = new CallBudget(maxCalls);
  const usesGlm = modelNames.some((name) => GLM_MODELS.has(name));
  const glmProvider = args["--glm-provider"] as string;
  const needsWorkers =
    modelNames.some((name) => WORKERS_MODELS.has(name)) || (usesGlm && glmProvider === "workers");
  const needsFireworks = usesGlm && glmProvider === "fireworks";
  let workersClient: WorkersAIClient | null = null;
  let fireworksClient: FireworksClient | null = null;
  if (needsWorkers) {
    workersClient = new WorkersAIClient(requireEnv("CLOUDFLARE_ACCOUNT_ID"), requireEnv("CLOUDFLARE_API_TOKEN"), { budget });
  }
  if (needsFireworks) {
    fireworksClient = new FireworksClient(requireEnv("FIREWORKS_API_KEY"), { budget });
  }
  const registry = buildRegistry(workersClient, fireworksClient, glmProvider);

  const now = new Date().toISOString().slice(0, 19); // 2026-12-07T15:04:05
  const runId =
    (args["--run-id"] as string | null) ??
    `run-${now.slice(0, 10).replace(/-/g, "")}-${now.slice(11).replace(/:/g, "")}`;
  const outDir = (args["--out"] as string | null) ?? join("results", runId);
  mkdirSync(outDir, { recursive: true });

  let items = loadItems(args["--data"] as string);
  let subset: Record<string, unknown> | null = null;
  const idsFile = args["--ids-file"] as string | null;
  const sample = args["--sample"] as number | null;
  if (idsFile || sample !== null) {
    let ids: string[] | null = null;
    if (idsFile) {
      ids = readFileSync(idsFile, "utf-8")
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith("#"));
    }
    try {
      items = selectItems(items, { ids, sampleN: sample, seed: args["--seed"] as number });
    } catch (exc) {
      console.error(`Error selecting items: ${(exc as Error).message}`);
      return 2;
    }
    subset =
      ids !== null
        ? { ids_file: basename(idsFile!), id_count: ids.length }
        : { sample_n: sample, seed: args["--seed"] as number };
    console.log(`Running on a subset of ${items.length} items: ${JSON.stringify(subset)}`);
  }

  const resultsPath = join(outDir, "results.jsonl");
  let existingRows: Array<Record<string, unknown>> = [];
  if (args["--append"] && existsSync(resultsPath)) {
    existingRows = readFileSync(resultsPath, "utf-8")
      .split(/\r\n|\r|\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }
  const completed = new Map<string, Set<string>>();
  for (const row of existingRows) {
    const key = `${row.model}\u0000${row.item_id}`;
    let done = completed.get(key);
    if (!done) {
      done = new Set<string>();
      completed.set(key, done);
    }
    done.add(row.task as string);
  }

  let rowsWritten = 0;
  let stoppedEarly = false;
  const observedModels = new Map<string, string>();
  const truncate = args["--append"] as boolean;
  if (!truncate) writeFileSync(resultsPath, "", "utf-8");

  for (const modelName of modelNames) {
    const adapter = registry.get(modelName)!;
    console.log(`== ${modelName} (${adapter.model_id})`);
    for (const item of items) {
      const done = completed.get(`${modelName}\u0000${item.id}`) ?? new Set<string>();
      const tasks = tasksForItem(item).filter(
        (task) => adapter.tasks.has(task) && !done.has(task),
      );
      if (tasks.length === 0) {
        console.log(`  ${item.id} [skip: already complete]`);
        continue;
      }
      let results: Record<string, TaskResult>;
      try {
        results = await adapter.evaluate(item, tasks);
      } catch (exc) {
        if (exc instanceof BudgetExceeded) {
          console.log(
            `BUDGET: stopping before ${modelName}/${item.id} (${budget.calls_made} calls made)`,
          );
          stoppedEarly = true;
          break;
        }
        if (exc instanceof ApiError) {
          results = {};
          for (const task of tasks) {
            results[task] = makeTaskResult(
              { model: adapter.name, model_id: adapter.model_id, task, item_id: item.id },
              { error: `api_error: ${exc.message.slice(0, 200)}` },
            );
          }
        } else {
          throw exc;
        }
      }
      for (const task of tasks) {
        const result = results[task];
        if (!observedModels.has(modelName)) {
          const rawModel =
            result.raw && typeof result.raw === "object" && !Array.isArray(result.raw)
              ? (result.raw as Record<string, unknown>).model
              : null;
          if (rawModel) observedModels.set(modelName, String(rawModel));
        }
        const row: Record<string, unknown> = {
          run_id: runId,
          model: result.model,
          model_id: result.model_id,
          task,
          item_id: item.id,
          question_kind: item.question_kind,
          language: item.language,
          tags: [...item.tags],
          secondary_route: item.secondary_route,
          gold: GOLD_FIELD[task](item),
          accepted: item.accepted,
          prediction: result.prediction,
          probabilities: result.probabilities,
          latency_ms: result.latency_ms,
          latency_total_ms: result.total_latency_ms,
          attempts: result.attempts,
          usage: result.usage,
          error: result.error,
          extras: result.extras,
          request_settings: adapter.settings,
          raw: result.raw,
        };
        appendFileSync(resultsPath, pyDumps(row) + "\n", "utf-8");
        rowsWritten += 1;
      }
      const status = tasks.every((task) => !results[task].error) ? "ok" : "ERROR";
      console.log(`  ${item.id} [${tasks.join(",")}] ${status}`);
    }
    if (stoppedEarly) break;
  }

  const allModels = new Map<string, Record<string, unknown>>();
  for (const row of existingRows) {
    allModels.set(row.model as string, {
      name: row.model,
      model_id: row.model_id,
      observed_model:
        (row.raw as Record<string, unknown> | null | undefined)?.model ?? null,
    });
  }
  for (const name of modelNames) {
    const entry =
      allModels.get(name) ??
      { name, model_id: registry.get(name)!.model_id, observed_model: null };
    if (observedModels.has(name)) {
      entry.observed_model = observedModels.get(name);
    }
    entry.settings = registry.get(name)!.settings;
    allModels.set(name, entry);
  }

  const callsAlready = args["--calls-already"] as number;
  const manifest: Record<string, unknown> = {
    run_id: runId,
    date: new Date().toISOString().slice(0, 19) + "+00:00",
    git_commit: gitCommit(),
    models: [...allModels.values()],
    data_file: basename(args["--data"] as string),
    item_count: items.length,
    subset,
    max_calls: callsAlready + maxCalls,
    calls_made: callsAlready + budget.calls_made,
    rows_written: existingRows.length + rowsWritten,
    stopped_early: stoppedEarly,
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
  console.log(`Wrote ${rowsWritten} rows, ${budget.calls_made} API calls -> ${outDir}`);
  if (stoppedEarly) {
    console.log("WARNING: run stopped early at the --max-calls budget; results are partial.");
  }
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
