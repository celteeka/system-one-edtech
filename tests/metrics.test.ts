/** Offline tests: metric functions, rescore, hybrids, flip rates. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HYBRID_SPECS,
  accuracy,
  classificationMetrics,
  expectedCalibrationError,
  flipRates,
  hybridRows,
  macroF1,
  multiclassBrier,
  normalizeText,
  parseFailureRate,
  parseHybridSpec,
  percentile,
  pipelineMetrics,
  rescoreRows,
  valuesMatch,
} from "../src/metrics.ts";
import { makeItem, makeRow } from "./helpers.ts";
import { LABELS } from "../src/tasks.ts";

// --- metric helpers ---------------------------------------------------------

test("accuracy counts null predictions as wrong", () => {
  assert.equal(accuracy(["a", "a", "b"], ["a", null, "b"]), 2 / 3);
});

test("macro F1 perfect and partial", () => {
  assert.equal(macroF1(["a", "b"], ["a", "b"]), 1.0);
  // only label 'a' predicted: f1(a)=2/3 (prec 0.5, rec 1.0), f1(b)=0
  assert.equal(macroF1(["a", "b"], ["a", "a"]), (2 / 3 + 0.0) / 2);
});

test("multiclass Brier perfect and zero-probability", () => {
  const labels = ["a", "b"];
  const perfect = [{ a: 1.0, b: 0.0 }, { a: 0.0, b: 1.0 }];
  assert.equal(multiclassBrier(["a", "b"], perfect, labels), 0.0);
  const confidentWrong = [{ a: 1.0, b: 0.0 }];
  assert.equal(multiclassBrier(["b"], confidentWrong, labels), 2.0);
  assert.equal(multiclassBrier(["a"], [null], labels), null);
});

test("expected calibration error of a perfectly-overconfident split", () => {
  const rows = [
    ["a", { a: 0.8, b: 0.2 }],
    ["b", { a: 0.8, b: 0.2 }],
  ] as const; // 80% confident, 50% correct -> |0.5-0.8| = 0.3
  const ece = expectedCalibrationError(
    rows.map((r) => r[0] as string | null),
    [...rows.map((r) => r[1])],
  );
  assert.ok(Math.abs(ece! - 0.3) < 1e-12);
});

test("percentile interpolates", () => {
  const values = [10.0, 20.0, 30.0, 40.0];
  assert.equal(percentile(values, 0.5), 25.0);
  assert.equal(percentile(values, 0.0), 10.0);
  assert.equal(percentile(values, 1.0), 40.0);
});

test("parse failure rate counts only parse-family errors", () => {
  const errors = [null, "parse_failure: no json", "invalid_label: 'x'", "api_error: boom"];
  assert.equal(parseFailureRate(errors), 0.5);
});

test("normalize text: casefold, punctuation, whitespace", () => {
  assert.equal(normalizeText("  Ben. "), "ben");
  assert.equal(normalizeText("IT'S 94402"), "it's 94402");
  assert.equal(normalizeText("a   b"), "a b");
});

test("values_match extraction rules", () => {
  assert.ok(valuesMatch(null, null));            // correctly found no value
  assert.ok(!valuesMatch(null, "Ben"));          // missed a value
  assert.ok(!valuesMatch("Ben", null));          // hallucinated a value
  assert.ok(valuesMatch("BEN", "Ben"));          // case-insensitive
  assert.ok(valuesMatch("94 402", "94402"));     // spaced zip vs canonical digits
  assert.ok(valuesMatch("02134", "02134"));      // leading zeros kept
  assert.ok(!valuesMatch("nine four four zero two", "94402")); // words aren't digits
  assert.ok(!valuesMatch("94402", "94403"));
});

// --- classification metric blocks -------------------------------------------

test("classification metrics report mixed accuracy", () => {
  const rows = [
    makeRow({ gold: "answered", prediction: "answered", tags: ["mixed"] }),
    makeRow({ gold: "needs_help", prediction: "answered", tags: ["mixed"] }),
    makeRow({ gold: "answered", prediction: "answered" }),
    makeRow({ gold: "confused", prediction: "confused" }),
  ];
  const metrics = classificationMetrics(rows, LABELS.route);
  assert.equal(metrics.n, 4);
  assert.equal(metrics.accuracy, 0.75);
  assert.equal(metrics.mixed_n, 2);
  assert.equal(metrics.mixed_accuracy, 0.5);
});

test("classification metrics per_label recall", () => {
  const rows = [
    makeRow({ gold: "answered", prediction: "answered" }),
    makeRow({ gold: "answered", prediction: "needs_help" }),
    makeRow({ gold: "needs_help", prediction: "needs_help" }),
    makeRow({ gold: "off_topic", prediction: "confused" }),
    makeRow({ gold: "answered", prediction: "answered", tags: ["mixed"] }),
    makeRow({ gold: "needs_help", prediction: "answered", tags: ["mixed"] }),
  ];
  const metrics = classificationMetrics(rows, LABELS.route);
  assert.deepEqual(metrics.per_label, {
    answered: { n: 3, correct: 2, recall: 2 / 3 },
    needs_help: { n: 2, correct: 1, recall: 0.5 },
    off_topic: { n: 1, correct: 0, recall: 0.0 },
  });
  // a label that only ever appears as a (wrong) prediction is not a key
  assert.ok(!("confused" in metrics.per_label));
  // per-label recall on the mixed subset mirrors mixed_accuracy
  assert.deepEqual(metrics.mixed_per_label, {
    answered: { n: 1, correct: 1, recall: 1.0 },
    needs_help: { n: 1, correct: 0, recall: 0.0 },
  });
  // no mixed rows -> no mixed per-label block, matching mixed_accuracy=null
  const plain = classificationMetrics(rows.slice(0, 4), LABELS.route);
  assert.equal(plain.mixed_per_label, null);
  assert.equal((plain.per_label as Record<string, { correct: number }>).off_topic.correct, 0);
  const empty = classificationMetrics([], LABELS.route);
  assert.deepEqual(empty.per_label, {});
});

test("has_answer metrics with noul probabilities", () => {
  const rows = [
    makeRow({ task: "has_answer", gold: "yes", prediction: "yes", probabilities: { yes: 0.9, no: 0.1 } }),
    makeRow({ task: "has_answer", gold: "no", prediction: "no", probabilities: { yes: 0.2, no: 0.8 } }),
    makeRow({ task: "has_answer", gold: "yes", prediction: "no", probabilities: { yes: 0.6, no: 0.4 } }),
  ];
  const metrics = classificationMetrics(rows, LABELS.has_answer);
  assert.equal(metrics.accuracy, 2 / 3);
  assert.equal(metrics.n_with_probabilities, 3);
  // brier over (yes, no): row1 0.01+0.01, row2 0.04+0.04, row3 0.16+0.16 -> 0.42/3
  assert.ok(Math.abs((metrics.brier as number) - 0.42 / 3) < 1e-15);
});

// --- pipeline ----------------------------------------------------------------

function stepRow(item: string, task: string, gold: unknown, pred: unknown, extra: Record<string, unknown> = {}) {
  return makeRow({ task, gold, prediction: pred, item_id: item, ...extra });
}

test("pipeline metrics: all steps must be correct", () => {
  const rows = [
    // turn-1: route + has_answer + extract, all correct
    stepRow("t1", "route", "answered", "answered"),
    stepRow("t1", "has_answer", "yes", "yes"),
    stepRow("t1", "extract", "Ben", "Ben"),
    // turn-2: route correct, has_answer wrong -> turn wrong
    stepRow("t2", "route", "needs_help", "needs_help", { tags: ["mixed"] }),
    stepRow("t2", "has_answer", "yes", "no", { tags: ["mixed"] }),
    stepRow("t2", "extract", "94402", "94402", { tags: ["mixed"] }),
    // turn-3: route + has_answer only, both correct
    stepRow("t3", "route", "off_topic", "off_topic"),
    stepRow("t3", "has_answer", "no", "no"),
    // turn-4: extract normalized match still counts (spaced zip)
    stepRow("t4", "route", "answered", "answered"),
    stepRow("t4", "has_answer", "yes", "yes"),
    stepRow("t4", "extract", "94402", "94 402"),
    // turn-5: an errored step sinks the turn
    stepRow("t5", "route", "answered", "answered"),
    stepRow("t5", "grade", "correct", null, { error: "parse_failure: no json" }),
  ];
  const pipeline = pipelineMetrics(rows);
  assert.equal(pipeline!.n_turns, 5);
  assert.equal(pipeline!.pipeline_accuracy, 3 / 5);
  assert.equal(pipeline!.mixed_n_turns, 1);
  assert.equal(pipeline!.mixed_pipeline_accuracy, 0.0);
});

test("pipeline metrics require route rows", () => {
  assert.equal(pipelineMetrics([makeRow({ task: "extract", gold: "Ben", prediction: "Ben" })]), null);
});

// --- rescore -----------------------------------------------------------------

function rescoreItems(): Map<string, ReturnType<typeof makeItem>> {
  // A tiny 'dataset' as Item objects: previous_question relabelled to
  // off_topic between the recorded run and the current data.
  return new Map([
    ["prev", makeItem({
      id: "prev",
      question_kind: "survey", expected_pattern: null, gold_grade: null,
      gold_value: null, gold_route: "off_topic",
      bot_question: "What's your zip code?", learner_message: "My name is Ben",
    })],
    ["ok", makeItem({ id: "ok" })],
  ]);
}

test("rescore rows relabels and drops", () => {
  const items = rescoreItems();
  const rows = [
    // old run recorded 'prev' as answered; current gold is off_topic
    makeRow({ item_id: "prev", task: "route", gold: "answered", prediction: "off_topic" }),
    // old run graded a lesson answer that is now ungraded -> dropped
    makeRow({ item_id: "prev", task: "grade", gold: "wrong_structure", prediction: "wrong_structure" }),
    // extract row whose gold became null -> dropped
    makeRow({ item_id: "prev", task: "extract", gold: "Ben", prediction: "Ben" }),
    // unchanged row
    makeRow({ item_id: "ok", task: "route", gold: "answered", prediction: "answered" }),
    // item not in the dataset: kept as recorded
    makeRow({ item_id: "ghost", task: "route", gold: "answered", prediction: "answered" }),
  ];
  const [rescored, stats] = rescoreRows(rows, items);
  const byKey = new Map(rescored.map((r) => [`${r.item_id}\u0000${r.task}`, r]));
  assert.equal(byKey.get("prev\u0000route")!.gold, "off_topic");
  assert.ok(!byKey.has("prev\u0000grade"));
  assert.ok(!byKey.has("prev\u0000extract"));
  assert.equal(byKey.get("ok\u0000route")!.gold, "answered");
  assert.equal(byKey.get("ghost\u0000route")!.gold, "answered");
  assert.equal(stats.relabelled, 1);
  assert.equal(stats.dropped, 2);
  assert.equal(stats.unknown_items, 1);
  assert.equal(stats.rows_out, 3);
});

test("rescore rows keep extract when gold stays", () => {
  const items = new Map([
    ["s", makeItem({
      id: "s", question_kind: "survey", expected_pattern: null, gold_grade: null,
      gold_value: "94402", gold_route: "answered",
      bot_question: "What's your zip code?", learner_message: "It's 94402",
    })],
  ]);
  const rows = [makeRow({ item_id: "s", task: "extract", gold: "94402", prediction: "94402" })];
  const [rescored, stats] = rescoreRows(rows, items);
  assert.equal(stats.dropped, 0);
  assert.equal(stats.relabelled, 0);
  assert.equal(rescored[0].gold, "94402");
});

// --- hybrid pipeline ---------------------------------------------------------

test("parse hybrid spec", () => {
  const spec = parseHybridSpec("route=clef,has_answer=clef,grade=glm,extract=clairic");
  assert.deepEqual(
    Object.fromEntries(spec),
    { route: "clef", has_answer: "clef", grade: "glm", extract: "clairic" },
  );
  assert.throws(() => parseHybridSpec("route clef"), /task=model/);
  assert.throws(() => parseHybridSpec("  "), /empty/);
});

function hybridFixtureRows() {
  // clef: route + has_answer + grade; glm: route + grade + extract; clairic: extract
  return [
    makeRow({ model: "clef", item_id: "t1", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef", item_id: "t1", task: "has_answer", gold: "yes", prediction: "yes" }),
    makeRow({ model: "clef", item_id: "t1", task: "grade", gold: "correct", prediction: "wrong_structure" }),
    makeRow({ model: "glm", item_id: "t1", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "glm", item_id: "t1", task: "has_answer", gold: "yes", prediction: "yes" }),
    makeRow({ model: "glm", item_id: "t1", task: "grade", gold: "correct", prediction: "correct" }),
    makeRow({ model: "clairic", item_id: "t1", task: "extract", gold: "Ben", prediction: "Ben" }),
    // t2: survey item, extract needed
    makeRow({ model: "clef", item_id: "t2", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef", item_id: "t2", task: "has_answer", gold: "yes", prediction: "yes" }),
    makeRow({ model: "glm", item_id: "t2", task: "extract", gold: "94402", prediction: "94402" }),
    makeRow({ model: "clairic", item_id: "t2", task: "extract", gold: "94402", prediction: "94 402" }),
  ];
}

test("hybrid pipeline uses the named model per step", () => {
  const rows = hybridFixtureRows();
  const spec = new Map([["route", "clef"], ["has_answer", "clef"], ["grade", "glm"], ["extract", "clairic"]]);
  const virtual = hybridRows(rows, spec, "hybrid-x");
  const chosen = new Map(virtual.map((r) => [`${r.item_id}\u0000${r.task}`, r]));
  // grade comes from glm (correct), not clef (wrong)
  assert.equal(chosen.get("t1\u0000grade")!.source_model, "glm");
  assert.equal(chosen.get("t1\u0000grade")!.model, "hybrid-x");
  assert.equal(chosen.get("t1\u0000grade")!.prediction, "correct");
  // extract comes from clairic: normalized match "94 402" == "94402"
  assert.equal(chosen.get("t2\u0000extract")!.source_model, "clairic");
  const pipeline = pipelineMetrics(virtual);
  assert.equal(pipeline!.n_turns, 2);
  assert.equal(pipeline!.pipeline_accuracy, 1.0);
});

test("hybrid pipeline penalizes missing steps", () => {
  const rows = hybridFixtureRows();
  // t1 has extract rows (from clairic) but the spec names glm, which never
  // ran extract on t1 -> synthetic incorrect step sinks the turn
  const spec = new Map([["route", "clef"], ["has_answer", "clef"], ["grade", "glm"], ["extract", "glm"]]);
  const virtual = hybridRows(rows, spec, "hybrid-y");
  const synthetic = virtual.filter((r) => r.item_id === "t1" && r.task === "extract");
  assert.equal(synthetic.length, 1);
  assert.equal(synthetic[0].source_model, "glm");
  assert.ok(synthetic[0].error!.startsWith("hybrid:"));
  assert.equal(synthetic[0].prediction, null);
  const pipeline = pipelineMetrics(virtual);
  // t1 fails (missing extract step); t2's extract comes from glm and is correct
  assert.equal(pipeline!.n_turns, 2);
  assert.equal(pipeline!.pipeline_accuracy, 0.5);

  // a spec that leaves needed steps unnamed, and names models that did not
  // run the route on t2: every turn fails
  const specBad = new Map([["route", "glm"], ["has_answer", "glm"], ["extract", "clef"]]);
  const virtualBad = hybridRows(rows, specBad, "hybrid-bad");
  const pipelineBad = pipelineMetrics(virtualBad);
  assert.equal(pipelineBad!.pipeline_accuracy, 0.0);
});

test("default hybrid specs parse", () => {
  for (const [, specText] of DEFAULT_HYBRID_SPECS) {
    const parsed = parseHybridSpec(specText);
    assert.ok(parsed.has("route") && parsed.has("grade"));
  }
});

// --- flip rates (bundled vs separate) ----------------------------------------

test("flip rates between bundled and separate variants", () => {
  const rows = [
    makeRow({ model: "clef", item_id: "i1", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef", item_id: "i2", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef-bundled", item_id: "i1", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef-bundled", item_id: "i2", task: "route", gold: "answered", prediction: "confused" }),
    // a task only one variant ran is not compared
    makeRow({ model: "clef", item_id: "i1", task: "grade", gold: "correct", prediction: "correct" }),
  ];
  const flips = flipRates(rows);
  assert.equal(flips.length, 1);
  assert.equal(flips[0].base, "clef");
  assert.equal(flips[0].bundled, "clef-bundled");
  assert.equal(flips[0].task, "route");
  assert.equal(flips[0].n, 2);
  assert.equal(flips[0].flip_rate, 0.5);
  assert.deepEqual(flipRates([makeRow({ model: "glm" })]), []);
});
