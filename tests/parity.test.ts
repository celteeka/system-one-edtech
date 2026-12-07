/** Parity tests: the TS port against artifacts produced by the Python
 * implementation (captured offline; no network, no API calls).
 *
 * - The dataset generator must reproduce data/core.jsonl byte for byte.
 * - The scorer must reproduce the committed Python summaries (numbers equal
 *   within 1e-12, same keys) for all three runs, including the rescored one.
 * - The adapters must build the same request JSON as the Python adapters
 *   (fixtures in tests/fixtures/parity.json).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeSummary } from "../src/metrics.ts";
import { loadItems, tasksForItem } from "../src/dataset.ts";
import { buildRegistry } from "../src/models/index.ts";
import { selectItems } from "../src/run.ts";
import { check, generate, renderDataset, SEED } from "../scripts/make_dataset.ts";
import { FakeClient } from "./helpers.ts";

const TOLERANCE = 1e-12;

function compare(a: unknown, b: unknown, path: string, problems: string[]): void {
  if (typeof a === "number" && typeof b === "number") {
    if (!(Number.isNaN(a) && Number.isNaN(b)) && Math.abs(a - b) > TOLERANCE) {
      problems.push(`${path}: got ${a}, expected ${b} (|diff| = ${Math.abs(a - b)})`);
    }
    return;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    if (a !== b) {
      problems.push(`${path}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
    }
    return;
  }
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  for (const key of Object.keys(aObj)) {
    if (!(key in bObj)) problems.push(`${path}: key '${key}' missing in the Python summary`);
  }
  for (const key of Object.keys(bObj)) {
    if (!(key in aObj)) problems.push(`${path}: extra key '${key}' vs the Python summary`);
  }
  for (const key of Object.keys(aObj)) {
    if (key in bObj) compare(aObj[key], bObj[key], `${path}.${key}`, problems);
  }
}

test("dataset generator reproduces data/core.jsonl byte for byte", () => {
  const items = generate(SEED);
  check(items);
  const rendered = renderDataset(items);
  const committed = readFileSync("data/core.jsonl", "utf-8");
  assert.equal(rendered, committed);
});

test("metrics parity: core2-20261202 summary.json", () => {
  runSummaryParity("results/core2-20261202", undefined, "results/core2-20261202/summary.json");
});

test("metrics parity: core-20261201 rescored against data/core.jsonl", () => {
  runSummaryParity(
    "results/core-20261201",
    "data/core.jsonl",
    "results/core-20261201/summary.rescored.json",
  );
});

test("metrics parity: bundled-20261202 summary.json", () => {
  runSummaryParity("results/bundled-20261202", undefined, "results/bundled-20261202/summary.json");
});

function runSummaryParity(dir: string, dataPath: string | undefined, expectPath: string): void {
  const rows = readFileSync(`${dir}/results.jsonl`, "utf-8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf-8"));
  const { summary } = computeSummary({ resultsDir: dir, rows, manifest, dataPath });
  const expected = JSON.parse(readFileSync(expectPath, "utf-8"));
  const problems: string[] = [];
  compare(summary, expected, dir, problems);
  assert.deepEqual(problems, [], `summary mismatches for ${dir}`);
}

test("adapter request payloads match the Python fixtures", async () => {
  const fixtures = JSON.parse(readFileSync("tests/fixtures/parity.json", "utf-8")) as {
    request_cases: Array<{
      model: string;
      item_id: string;
      tasks: string[];
      calls: Array<{ model_id: string; payload: Record<string, unknown> }>;
    }>;
  };
  const items = loadItems("data/core.jsonl");
  const byId = new Map(items.map((item) => [item.id, item]));
  const workers = new FakeClient({});
  const fireworks = new FakeClient({});
  const registry = buildRegistry(workers, fireworks, "fireworks");

  for (const c of fixtures.request_cases) {
    const adapter = registry.get(c.model)!;
    const item = byId.get(c.item_id)!;
    const tasks = tasksForItem(item).filter((t) => adapter.tasks.has(t));
    workers.calls.length = 0;
    fireworks.calls.length = 0;
    await adapter.evaluate(item, tasks);
    const client = (adapter as unknown as { client: FakeClient }).client;
    const got = client.calls.map(([modelId, payload]) => ({ model_id: modelId, payload }));
    assert.deepEqual(got, c.calls, `${c.model} / ${c.item_id} request payloads diverge`);
  }
});

test("select_items matches the Python draw for sample_n=60 seed=7", () => {
  const fixtures = JSON.parse(readFileSync("tests/fixtures/parity.json", "utf-8")) as {
    select_items_sample60_seed7: string[];
  };
  const items = loadItems("data/core.jsonl");
  const sampled = selectItems(items, { sampleN: 60, seed: 7 });
  assert.deepEqual(
    sampled.map((item) => item.id),
    fixtures.select_items_sample60_seed7,
  );
});
