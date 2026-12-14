/** Offline tests: metric functions, rescore, hybrids, flip rates, acceptance. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HYBRID_SPECS,
  ACCEPTABLE_GRADES,
  accuracy,
  acceptanceMetrics,
  answerKeyValue,
  classificationMetrics,
  expectedCalibrationError,
  extractionMetrics,
  flipRates,
  hybridRows,
  levenshtein,
  macroF1,
  multiclassBrier,
  normalizeText,
  parseFailureRate,
  parseHybridSpec,
  percentile,
  pipelineMetrics,
  rescoreRows,
  valuesMatch,
  wordAcceptable,
} from "../src/metrics.ts";
import { makeItem, makeRow, makeWordItem } from "./helpers.ts";
import { GRADE, LABELS } from "../src/tasks.ts";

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
  assert.equal(normalizeText("  Walking. "), "walking");
  assert.equal(normalizeText("IT'S WALKING!"), "it's walking");
  assert.equal(normalizeText("a   b"), "a b");
});

test("values_match extraction rules", () => {
  assert.ok(valuesMatch(null, null));            // correctly found no value
  assert.ok(!valuesMatch(null, "walking"));      // missed a value
  assert.ok(!valuesMatch("walking", null));      // hallucinated a value
  assert.ok(valuesMatch("WALKING", "walking"));  // case-insensitive
  assert.ok(valuesMatch("4 567", "4567"));       // digit groups compare digit-wise
  assert.ok(!valuesMatch("one two three", "123")); // words aren't digits
  assert.ok(!valuesMatch("walking", "cooking"));
});

test("answerKeyValue applies the key's gold_value derivation", () => {
  assert.equal(answerKeyValue("walking!"), "walking");
  assert.equal(answerKeyValue("WALKING"), "walking");
  assert.equal(answerKeyValue("  Walking. "), "walking");
  assert.equal(answerKeyValue("walking?"), "walking");
  assert.equal(answerKeyValue("walking"), "walking");
  // only surrounding punctuation is stripped; inner text is untouched
  assert.equal(answerKeyValue("it's walking!"), "it's walking");
  assert.equal(answerKeyValue("walking, i think"), "walking, i think");
});

test("extraction exact_match is the key's value match", () => {
  const rows = [
    makeRow({ task: "extract", gold: "walking", prediction: "walking" }),
    makeRow({ task: "extract", gold: "walking", prediction: "WALKING" }),
    makeRow({ task: "extract", gold: "walking", prediction: "walking!" }),
    makeRow({ task: "extract", gold: "walking", prediction: "Walking." }),
    makeRow({ task: "extract", gold: "walkin", prediction: "WALKIN" }),
    makeRow({ task: "extract", gold: null, prediction: null }), // correctly found none
    makeRow({ task: "extract", gold: "walking", prediction: null }), // missed
    makeRow({ task: "extract", gold: null, prediction: "walking" }), // hallucinated
    makeRow({ task: "extract", gold: "walking", prediction: "cooking" }),
    makeRow({ task: "extract", gold: "walking", prediction: "it's walking!" }), // whole message
  ];
  const metrics = extractionMetrics(rows);
  assert.equal(metrics.n, 10);
  // 6 of 10 match under the key's derivation (case and surrounding
  // punctuation ignored; wrong values and whole-message values do not)
  assert.equal(metrics.exact_match, 6 / 10);
  // the fuller normalization agrees on this set
  assert.equal(metrics.normalized_match, 6 / 10);
});

// --- grade labels and per-label metrics --------------------------------------

test("grade label set includes wrong_sentence (copy-only label)", () => {
  assert.deepEqual([...LABELS[GRADE]], [
    "correct", "small_error", "wrong_sentence", "wrong_structure", "in_spanish",
  ]);
  assert.ok(ACCEPTABLE_GRADES.has("correct"));
  assert.ok(ACCEPTABLE_GRADES.has("small_error"));
  assert.ok(!ACCEPTABLE_GRADES.has("wrong_sentence"));
  assert.ok(!ACCEPTABLE_GRADES.has("wrong_structure"));
  assert.ok(!ACCEPTABLE_GRADES.has("in_spanish"));
});

test("classification metrics report mixed accuracy and per_label", () => {
  const rows = [
    makeRow({ gold: "correct", prediction: "correct", tags: ["mixed"] }),
    makeRow({ gold: "correct", prediction: "small_error", tags: ["mixed"] }),
    makeRow({ gold: "wrong_sentence", prediction: "wrong_sentence" }),
    makeRow({ gold: "wrong_structure", prediction: "in_spanish" }),
  ];
  const metrics = classificationMetrics(rows, LABELS[GRADE]);
  assert.equal(metrics.n, 4);
  assert.equal(metrics.accuracy, 0.5);
  assert.equal(metrics.mixed_n, 2);
  assert.equal(metrics.mixed_accuracy, 0.5); // small_error is a wrong label, right family? no: 1 of 2 exact
  const perLabel = metrics.per_label as Record<string, { n: number; correct: number }>;
  assert.equal(perLabel.correct.n, 2);
  assert.equal(perLabel.correct.correct, 1);
  assert.equal(perLabel.wrong_structure.correct, 0);
});

test("has_answer metrics with probabilities", () => {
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
    // turn-1: route + has_answer + grade, all correct
    stepRow("t1", "route", "answered", "answered"),
    stepRow("t1", "has_answer", "yes", "yes"),
    stepRow("t1", "grade", "correct", "correct"),
    // turn-2: route correct, has_answer wrong -> turn wrong
    stepRow("t2", "route", "needs_help", "needs_help", { tags: ["mixed"] }),
    stepRow("t2", "has_answer", "yes", "no", { tags: ["mixed"] }),
    stepRow("t2", "grade", "correct", "correct", { tags: ["mixed"] }),
    // turn-3: route + has_answer only, both correct
    stepRow("t3", "route", "off_topic", "off_topic"),
    stepRow("t3", "has_answer", "no", "no"),
    // turn-4: extract counts via the normalized match
    stepRow("t4", "route", "answered", "answered"),
    stepRow("t4", "has_answer", "yes", "yes"),
    stepRow("t4", "extract", "walking", "WALKING"),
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
  assert.equal(pipelineMetrics([makeRow({ task: "extract", gold: "walking", prediction: "walking" })]), null);
});

// --- word acceptance (D2: equal or one letter edit away) ----------------------

test("levenshtein distance", () => {
  assert.equal(levenshtein("walking", "walking"), 0);
  assert.equal(levenshtein("walking", "walkin"), 1);   // deletion
  assert.equal(levenshtein("walking", "walkingg"), 1); // insertion
  assert.equal(levenshtein("walking", "walkimg"), 1);  // substitution
  assert.equal(levenshtein("walking", "wlaking"), 2);  // transposition is two edits
  assert.equal(levenshtein("walking", "cooking"), 3);
  assert.equal(levenshtein("", "abc"), 3);
});

test("word acceptance: equal or within one letter edit", () => {
  assert.ok(wordAcceptable("walking", "walking"));
  assert.ok(wordAcceptable("WALKING", "walking")); // normalized
  assert.ok(wordAcceptable("walkin", "walking"));
  assert.ok(wordAcceptable("walkingg", "walking"));
  assert.ok(wordAcceptable("walkimg", "walking"));
  assert.ok(!wordAcceptable("wlaking", "walking")); // transposition is two edits
  assert.ok(!wordAcceptable("cooking", "walking"));
  assert.ok(!wordAcceptable("walk", "walking"));    // two letters short
  assert.ok(!wordAcceptable(null, "walking"));
  // pipe-separated accepted lists
  assert.ok(wordAcceptable("running", "walking|running"));
  assert.ok(!wordAcceptable("cooking", "walking|running"));
});

// --- acceptance metrics (false rejections / false acceptances) -----------------

test("acceptance metrics: false rejections and false acceptances, overall and per kind", () => {
  const rows = [
    // clef: copy grading, 1 false rejection (acceptable gold, wrong label)
    makeRow({ model: "clef", task: "grade", question_kind: "copy", gold: "correct", prediction: "wrong_sentence", item_id: "i1" }),
    makeRow({ model: "clef", task: "grade", question_kind: "copy", gold: "small_error", prediction: "correct", item_id: "i2" }),
    // 1 false acceptance (not-acceptable gold, marked acceptable)
    makeRow({ model: "clef", task: "grade", question_kind: "copy", gold: "wrong_sentence", prediction: "correct", item_id: "i3" }),
    makeRow({ model: "clef", task: "grade", question_kind: "copy", gold: "wrong_sentence", prediction: "wrong_sentence", item_id: "i4" }),
    // own: all acceptable, one predicted small_error (still acceptable)
    makeRow({ model: "clef", task: "grade", question_kind: "own", gold: "correct", prediction: "small_error", item_id: "i5" }),
    makeRow({ model: "clef", task: "grade", question_kind: "own", gold: "correct", prediction: "wrong_structure", item_id: "i6" }),
    // no answer inside: excluded from acceptance entirely
    makeRow({ model: "clef", task: "grade", question_kind: "copy", gold: null, prediction: null, item_id: "i7" }),
    // word rows for another model: gold acceptable, prediction missed
    makeRow({ model: "clairic", task: "extract", question_kind: "word", gold: "walking", prediction: "cooking", accepted: "walking", item_id: "i8" }),
    makeRow({ model: "clairic", task: "extract", question_kind: "word", gold: "walkin", prediction: "WALKING", accepted: "walking", item_id: "i9" }),
    // extraction without an acceptance rule (v1-style rows) is excluded
    makeRow({ model: "clairic", task: "extract", question_kind: "word", gold: "cooking", prediction: "cooking", item_id: "i10" }),
    // route rows never count
    makeRow({ model: "clef", task: "route", question_kind: "copy", gold: "answered", prediction: "answered", item_id: "i11" }),
  ];
  const acceptance = acceptanceMetrics(rows);
  const clef = acceptance.clef as any;
  assert.equal(clef.overall.n_answers, 6);
  assert.equal(clef.overall.acceptable_gold, 4);
  assert.equal(clef.overall.false_rejections, 2);
  assert.equal(clef.overall.not_acceptable_gold, 2);
  assert.equal(clef.overall.false_acceptances, 1);
  assert.ok(Math.abs(clef.overall.false_rejection_rate - 2 / 4) < 1e-12);
  assert.ok(Math.abs(clef.overall.false_acceptance_rate - 1 / 2) < 1e-12);
  assert.deepEqual(Object.keys(clef.by_kind), ["copy", "own"]);
  assert.equal(clef.by_kind.copy.n_answers, 4);
  assert.equal(clef.by_kind.copy.acceptable_gold, 2);
  assert.equal(clef.by_kind.copy.false_rejections, 1);
  assert.equal(clef.by_kind.copy.false_acceptances, 1);
  assert.equal(clef.by_kind.own.n_answers, 2);
  assert.equal(clef.by_kind.own.acceptable_gold, 2);
  assert.equal(clef.by_kind.own.false_rejections, 1);
  assert.equal(clef.notes, undefined);

  const clairic = acceptance.clairic as any;
  assert.equal(clairic.overall.n_answers, 2);
  assert.equal(clairic.overall.acceptable_gold, 2);
  assert.equal(clairic.overall.false_rejections, 1); // "cooking" predicted on gold walking
  assert.equal(clairic.overall.false_acceptances, 0);
  assert.deepEqual(Object.keys(clairic.by_kind), ["word"]);
});

test("acceptance metrics note the strict baseline's missing own output", () => {
  const rows = [
    makeRow({ model: "strict", task: "grade", question_kind: "own", gold: "correct", prediction: null, error: "no_output: strict cannot grade own sentences", item_id: "i1" }),
    makeRow({ model: "strict", task: "grade", question_kind: "copy", gold: "correct", prediction: "correct", item_id: "i2" }),
  ];
  const acceptance = acceptanceMetrics(rows);
  const strict = acceptance.strict as any;
  assert.equal(strict.overall.n_answers, 2);
  assert.equal(strict.overall.false_rejections, 1); // the own item
  assert.deepEqual(strict.notes, ["no output on own sentences: counted as not acceptable"]);
});

// --- rescore -----------------------------------------------------------------

function rescoreItems(): Map<string, ReturnType<typeof makeItem>> {
  // A tiny 'dataset': the item was relabelled between the recorded run and
  // the current data (off_topic now), and the word item changed target word.
  return new Map([
    ["prev", makeItem({
      id: "prev", gold_route: "off_topic", gold_grade: null, learner_message: "what?",
    })],
    ["w1", makeWordItem({ id: "w1", accepted: "walking" })],
    ["ok", makeItem({ id: "ok" })],
  ]);
}

test("rescore rows relabel, drop and refresh accepted", () => {
  const items = rescoreItems();
  const rows = [
    // old run recorded 'prev' as answered with a grade; current gold is off_topic -> dropped
    makeRow({ item_id: "prev", task: "grade", gold: "correct", prediction: "correct" }),
    // old run recorded 'prev' route as answered; current gold is off_topic
    makeRow({ item_id: "prev", task: "route", gold: "answered", prediction: "off_topic" }),
    // word row: gold and accepted re-derived from the current item
    makeRow({ item_id: "w1", task: "extract", gold: "runing", prediction: "walking", accepted: "runing" }),
    // unchanged row
    makeRow({ item_id: "ok", task: "route", gold: "answered", prediction: "answered" }),
    // item not in the dataset: kept as recorded
    makeRow({ item_id: "ghost", task: "route", gold: "answered", prediction: "answered" }),
  ];
  const [rescored, stats] = rescoreRows(rows, items);
  const byKey = new Map(rescored.map((r) => [`${r.item_id}\u0000${r.task}`, r]));
  assert.ok(!byKey.has("prev\u0000grade")); // dropped: gold became null
  assert.equal(byKey.get("prev\u0000route")!.gold, "off_topic");
  assert.equal(byKey.get("w1\u0000extract")!.gold, "walking");
  assert.equal(byKey.get("w1\u0000extract")!.accepted, "walking");
  assert.equal(byKey.get("ok\u0000route")!.gold, "answered");
  assert.equal(byKey.get("ghost\u0000route")!.gold, "answered");
  assert.equal(stats.relabelled, 2);
  assert.equal(stats.dropped, 1);
  assert.equal(stats.unknown_items, 1);
  assert.equal(stats.rows_out, 4);
});

test("rescore rows keep extract when gold stays", () => {
  const items = new Map([["w", makeWordItem({ id: "w" })]]);
  const rows = [makeRow({ item_id: "w", task: "extract", gold: "walking", prediction: "walking", accepted: "walking" })];
  const [rescored, stats] = rescoreRows(rows, items);
  assert.equal(stats.dropped, 0);
  assert.equal(stats.relabelled, 0);
  assert.equal(rescored[0].gold, "walking");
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
    makeRow({ model: "clairic", item_id: "t1", task: "extract", gold: "walking", prediction: "walking" }),
    // t2: word item, extract needed
    makeRow({ model: "clef", item_id: "t2", task: "route", gold: "answered", prediction: "answered" }),
    makeRow({ model: "clef", item_id: "t2", task: "has_answer", gold: "yes", prediction: "yes" }),
    makeRow({ model: "glm", item_id: "t2", task: "extract", gold: "walking", prediction: "walking" }),
    makeRow({ model: "clairic", item_id: "t2", task: "extract", gold: "walking", prediction: "walkin" }),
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
  // extract comes from clairic: normalized match "walkin" is within one edit, but
  // the pipeline step uses valuesMatch, so "walkin" != "walking" sinks t2
  assert.equal(chosen.get("t2\u0000extract")!.source_model, "clairic");
  const pipeline = pipelineMetrics(virtual);
  assert.equal(pipeline!.n_turns, 2);
  assert.equal(pipeline!.pipeline_accuracy, 0.5);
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
