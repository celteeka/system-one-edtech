/** Offline tests: dataset v2 loading and validation. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Item, loadItems, tasksForItem } from "../src/dataset.ts";
import { COPY_Q1, makeItem, makeWordItem, OWN_Q, SENTENCE_1, WORD_Q } from "./helpers.ts";

function writeTemp(name: string, lines: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "s1e-"));
  const path = join(dir, name);
  writeFileSync(path, lines.join("\n") + "\n", "utf-8");
  return path;
}

test("tasks_for_item: grade for copy/own, extract for word", () => {
  const copy = makeItem();
  const own = makeItem({ question_kind: "own", bot_question: OWN_Q, expected_pattern: "enjoy(s) + verb-ing", accepted: null });
  const word = makeWordItem();
  const copyNoAnswer = makeItem({ gold_route: "needs_help", gold_grade: null });
  const wordNoAnswer = makeWordItem({ gold_route: "confused", gold_value: null });
  assert.deepEqual(tasksForItem(copy), ["route", "has_answer", "grade"]);
  assert.deepEqual(tasksForItem(own), ["route", "has_answer", "grade"]);
  assert.deepEqual(tasksForItem(word), ["route", "has_answer", "extract"]);
  assert.deepEqual(tasksForItem(copyNoAnswer), ["route", "has_answer"]);
  assert.deepEqual(tasksForItem(wordNoAnswer), ["route", "has_answer"]);
});

test("has_answer gold derivation", () => {
  assert.equal(makeItem().has_answer_gold, "yes"); // route answered
  assert.equal(
    makeItem({
      gold_route: "needs_help", secondary_route: "answered", gold_grade: "correct",
      tags: ["mixed"],
    }).has_answer_gold,
    "yes", // secondary answered
  );
  assert.equal(makeItem({ gold_route: "needs_help", gold_grade: null }).has_answer_gold, "no");
  assert.equal(makeItem({ gold_route: "off_topic", gold_grade: null, accepted: SENTENCE_1 }).has_answer_gold, "no");
});

test("load_items validates every rule (point by point)", () => {
  const base = {
    id: "x", question_kind: "copy", bot_question: COPY_Q1,
    expected_pattern: SENTENCE_1, learner_message: SENTENCE_1,
    gold_route: "answered", language: "en", gold_grade: "correct",
    accepted: SENTENCE_1,
  };
  const lines = [
    JSON.stringify(base),
    JSON.stringify({ ...base, id: "bad-kind", question_kind: "quiz" }),
    JSON.stringify({ ...base, id: "bad-language", language: "fr" }),
    JSON.stringify({ ...base, id: "bad-secondary", secondary_route: "answered" }),
    JSON.stringify({ ...base, id: "bad-mixed-tag", secondary_route: "confused", tags: ["clean"] }),
    JSON.stringify({ ...base, id: "bad-grade-null", gold_grade: null }),
    JSON.stringify({ ...base, id: "bad-grade-set", gold_route: "off_topic", gold_grade: "correct" }),
    JSON.stringify({ ...base, id: "bad-own-label", question_kind: "own", accepted: null, expected_pattern: "enjoy(s) + verb-ing", gold_grade: "wrong_sentence" }),
    JSON.stringify({ ...base, id: "bad-own-accepted", question_kind: "own", expected_pattern: "enjoy(s) + verb-ing" }),
    JSON.stringify({ ...base, id: "bad-copy-accepted", accepted: null }),
    JSON.stringify({ ...base, id: "bad-word-grade", question_kind: "word", expected_pattern: null, accepted: "walking", gold_grade: "correct" }),
    JSON.stringify({ ...base, id: "bad-word-accepted", question_kind: "word", expected_pattern: null, gold_grade: null, accepted: null }),
    JSON.stringify({ ...base, id: "bad-word-value", question_kind: "word", expected_pattern: null, accepted: "walking", gold_grade: null, gold_value: null }),
    JSON.stringify({ ...base, id: "bad-copy-value", gold_value: "walking" }),
  ];
  const path = writeTemp("d.jsonl", lines);
  assert.throws(() => loadItems(path), /question_kind/);
  // point-by-point: each bad line is isolated (1-based line numbers)
  const expectations: Array<[number, RegExp]> = [
    [3, /language/],
    [4, /secondary_route must differ/],
    [5, /'mixed' tag/],
    [6, /gold_grade/],
    [7, /gold_grade/],
    [8, /wrong_sentence/],
    [9, /accepted/],
    [10, /accepted/],
    [11, /gold_grade/],
    [12, /accepted/],
    [13, /gold_value/],
    [14, /gold_value/],
  ];
  for (const [lineNo, pattern] of expectations) {
    assert.throws(
      () => loadItems(writeTemp(`bad-${lineNo}.jsonl`, [lines[lineNo - 1]])),
      pattern,
      `line ${lineNo} should fail with ${pattern}`,
    );
  }
});

test("load_items accepts the empty message (D5)", () => {
  const path = writeTemp("ok.jsonl", [
    JSON.stringify({
      id: "empty-1", question_kind: "copy", bot_question: COPY_Q1,
      expected_pattern: SENTENCE_1, learner_message: "", gold_route: "off_topic",
      language: "en", gold_grade: null, accepted: SENTENCE_1, tags: ["empty"],
    }),
  ]);
  const items = loadItems(path);
  assert.equal(items[0].learner_message, "");
  assert.equal(items[0].gold_route, "off_topic");
  assert.equal(items[0].has_answer_gold, "no");
  assert.deepEqual(tasksForItem(items[0]), ["route", "has_answer"]);
});

test("load_items accepts mixed help/account turns with kept answers", () => {
  const path = writeTemp("mixed.jsonl", [
    JSON.stringify({
      id: "mixed-1", question_kind: "copy", bot_question: COPY_Q1,
      expected_pattern: SENTENCE_1,
      learner_message: "She enjoys cooking for her neighbors. but the audio isn't loading",
      language: "en", gold_route: "needs_help", secondary_route: "answered",
      gold_grade: "correct", accepted: SENTENCE_1, tags: ["mixed"],
    }),
    JSON.stringify({
      id: "mixed-2", question_kind: "word", bot_question: WORD_Q,
      expected_pattern: null, learner_message: "walking but the audio isn't loading",
      language: "en", gold_route: "needs_help", secondary_route: "answered",
      gold_value: "walking", gold_grade: null, accepted: "walking", tags: ["mixed"],
    }),
    JSON.stringify({
      id: "pure-help", question_kind: "own", bot_question: OWN_Q,
      expected_pattern: "enjoy(s) + verb-ing", learner_message: "no carga el audio",
      language: "es", gold_route: "needs_help", gold_grade: null, accepted: null,
    }),
  ]);
  const items = loadItems(path);
  assert.equal(items[0].gold_grade, "correct");
  assert.equal(items[0].has_answer_gold, "yes");
  assert.deepEqual(tasksForItem(items[0]), ["route", "has_answer", "grade"]);
  assert.equal(items[1].gold_value, "walking");
  assert.deepEqual(tasksForItem(items[1]), ["route", "has_answer", "extract"]);
  assert.equal(items[2].gold_grade, null);
  assert.deepEqual(tasksForItem(items[2]), ["route", "has_answer"]);
});

test("Item defaults: no accepted, empty tags allowed", () => {
  const item = new Item("x", "own", OWN_Q, "I enjoy reading.", "answered");
  assert.equal(item.accepted, null);
  assert.deepEqual(item.tags, []);
  assert.equal(item.has_answer_gold, "yes");
});
