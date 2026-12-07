/** End-to-end, fully offline: run the strict baseline over data/smoke.jsonl
 * with the real runner CLI, score it with the real metrics CLI, and check
 * the summary shape including the acceptance block. No API calls: the
 * strict baseline is pure code ($0, no network) and no other models run.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadItems, tasksForItem } from "../src/dataset.ts";
import { StrictAdapter, strictNormalize } from "../src/models/strict.ts";
import { wordAcceptable } from "../src/metrics.ts";

const REPO = new URL("../", import.meta.url).pathname;

function run(args: string[]): string {
  return execFileSync(process.execPath, args, { cwd: REPO, encoding: "utf-8" });
}

test("strict run + metrics CLI produce a complete summary, offline", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "s1e-run-"));
  const runDir = join(outDir, "run");

  const runOutput = run([
    "src/run.ts",
    "--models", "strict",
    "--data", "data/smoke.jsonl",
    "--out", runDir,
    "--run-id", "fake-strict",
    "--max-calls", "0", // strict makes no calls; the budget must never trigger
  ]);
  assert.ok(runOutput.includes("== strict (strict)"));
  assert.ok(existsSync(join(runDir, "results.jsonl")));
  assert.ok(existsSync(join(runDir, "manifest.json")));

  const manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf-8"));
  assert.equal(manifest.run_id, "fake-strict");
  assert.equal(manifest.calls_made, 0); // $0, no network
  assert.equal(manifest.models.length, 1);
  assert.equal(manifest.models[0].name, "strict");
  assert.equal(manifest.models[0].settings.cost_usd_per_call, 0);
  assert.equal(manifest.stopped_early, false);

  const rows = readFileSync(join(runDir, "results.jsonl"), "utf-8")
    .split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  // rows exist for grade (copy/own answers) and extract (word answers), never route
  assert.ok(rows.length > 0);
  assert.ok(rows.every((row) => row.task === "grade" || row.task === "extract"));
  assert.ok(rows.every((row) => typeof row.accepted === "string" || row.accepted === null));

  run(["src/metrics.ts", "--results", runDir]);
  const summary = JSON.parse(readFileSync(join(runDir, "summary.json"), "utf-8"));
  assert.ok(existsSync(join(runDir, "summary.json")));

  // all the familiar blocks are still there
  assert.ok(summary.metrics["strict/grade"]);
  assert.ok(summary.metrics["strict/extract"]);
  assert.equal(summary.pipeline.strict, undefined); // strict does not route
  assert.deepEqual(summary.flip_rates, []);

  // the acceptance block: false rejections / false acceptances, overall and per kind
  const acceptance = summary.acceptance.strict;
  assert.ok(acceptance, "summary.acceptance.strict exists");
  for (const key of ["n_answers", "acceptable_gold", "false_rejections", "false_rejection_rate", "not_acceptable_gold", "false_acceptances", "false_acceptance_rate"]) {
    assert.ok(key in acceptance.overall, `overall.${key}`);
  }
  assert.ok(acceptance.by_kind.copy);
  assert.ok(acceptance.by_kind.own);
  assert.ok(acceptance.by_kind.word);
  assert.deepEqual(acceptance.notes, ["no output on own sentences: counted as not acceptable"]);

  // recompute the expected numbers from the dataset with the same rules
  const adapter = new StrictAdapter();
  const expected = { n: 0, acceptable: 0, fr: 0, notAcceptable: 0, fa: 0 };
  for (const item of loadItems("data/smoke.jsonl")) {
    for (const task of tasksForItem(item).filter((t) => adapter.supports(t))) {
      const result = task === "grade" ? await adapter.grade(item) : await adapter.extract(item);
      if (task === "grade") {
        if (item.gold_grade === null) continue;
        const goldOk = item.gold_grade === "correct" || item.gold_grade === "small_error";
        const predOk = result.prediction === "correct" || result.prediction === "small_error";
        expected.n += 1;
        if (goldOk) { expected.acceptable += 1; if (!predOk) expected.fr += 1; }
        else { expected.notAcceptable += 1; if (predOk) expected.fa += 1; }
      } else {
        if (item.gold_value === null) continue;
        const goldOk = wordAcceptable(item.gold_value, item.accepted!);
        const predOk = result.prediction !== null && wordAcceptable(result.prediction, item.accepted!);
        expected.n += 1;
        if (goldOk) { expected.acceptable += 1; if (!predOk) expected.fr += 1; }
        else { expected.notAcceptable += 1; if (predOk) expected.fa += 1; }
      }
    }
  }
  assert.equal(acceptance.overall.n_answers, expected.n);
  assert.equal(acceptance.overall.acceptable_gold, expected.acceptable);
  assert.equal(acceptance.overall.false_rejections, expected.fr);
  assert.equal(acceptance.overall.not_acceptable_gold, expected.notAcceptable);
  assert.equal(acceptance.overall.false_acceptances, expected.fa);

  // the strict baseline's story: it rejects acceptable answers (UK spelling,
  // typos, own sentences, whole-message word values), so false rejections > 0
  assert.ok(acceptance.overall.false_rejections > 0);
  // and it never accepts a not-acceptable gold answer by exact matching
  assert.equal(acceptance.overall.false_acceptances, 0);

  // grade rows for own items are all no_output rows (counted as not acceptable)
  const ownRows = rows.filter((row) => row.task === "grade" && row.question_kind === "own");
  assert.ok(ownRows.length > 0);
  assert.ok(ownRows.every((row) => row.prediction === null && row.error.startsWith("no_output")));
  assert.equal(acceptance.by_kind.own.false_rejections, acceptance.by_kind.own.acceptable_gold);
});

test("strictNormalize is used for the word value (whole message)", () => {
  // a smoke sanity check on the rule the end-to-end above relies on
  assert.equal(strictNormalize("  WALKING. "), "walking");
});
