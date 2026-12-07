/** Offline tests: dataset loading and validation (port of the Python tests). */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Item, loadItems, tasksForItem } from "../src/dataset.ts";
import { makeItem } from "./helpers.ts";

test("tasks_for_item: answer-bearing turns get extract/grade", () => {
  const survey = makeItem({
    question_kind: "survey", expected_pattern: null, gold_grade: null, gold_value: "Ben",
  });
  const previousZip = makeItem({
    question_kind: "survey", expected_pattern: null, gold_grade: null, gold_value: null,
    gold_route: "off_topic", learner_message: "My name is Ben", tags: ["previous_question"],
  });
  const lessonGraded = makeItem();
  const lessonMixedGraded = makeItem({
    gold_route: "needs_help", secondary_route: "answered", gold_grade: "correct",
    learner_message: "I live in Lima but the audio isn't working", tags: ["mixed"],
  });
  const lessonUngraded = makeItem({ gold_route: "needs_help", gold_grade: null });
  assert.deepEqual(tasksForItem(survey), ["route", "has_answer", "extract"]);
  assert.deepEqual(tasksForItem(previousZip), ["route", "has_answer"]); // no gold value -> no extract
  assert.deepEqual(tasksForItem(lessonGraded), ["route", "has_answer", "grade"]);
  assert.deepEqual(tasksForItem(lessonMixedGraded), ["route", "has_answer", "grade"]);
  assert.deepEqual(tasksForItem(lessonUngraded), ["route", "has_answer"]);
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
  assert.equal(makeItem({ gold_route: "off_topic", gold_grade: null }).has_answer_gold, "no");
  // previous_question turns are off_topic now: no answer to THIS question
  const previous = makeItem({
    question_kind: "survey", expected_pattern: null, gold_grade: null, gold_value: null,
    gold_route: "off_topic", learner_message: "My name is Ben", tags: ["previous_question"],
  });
  assert.equal(previous.has_answer_gold, "no");
});

function writeTemp(name: string, lines: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "s1e-"));
  const path = join(dir, name);
  writeFileSync(path, lines.join("\n") + "\n", "utf-8");
  return path;
}

test("load_items validates every rule (point by point)", () => {
  const lines = [
    JSON.stringify({
      id: "s1", question_kind: "survey", bot_question: "What's your name?",
      learner_message: "Call me Ben", gold_route: "answered", language: "en", gold_value: "Ben",
    }),
    JSON.stringify({ id: "bad-kind", question_kind: "quiz", bot_question: "?", learner_message: "?", gold_route: "answered" }),
    JSON.stringify({ id: "bad-language", question_kind: "survey", bot_question: "?", learner_message: "?", gold_route: "answered", language: "fr", gold_value: "x" }),
    JSON.stringify({ id: "bad-secondary", question_kind: "survey", bot_question: "?", learner_message: "?", gold_route: "answered", language: "en", secondary_route: "answered" }),
    JSON.stringify({ id: "bad-mixed-tag", question_kind: "survey", bot_question: "?", learner_message: "?", gold_route: "answered", language: "en", secondary_route: "confused", gold_value: "Ben", tags: ["clean"] }),
    JSON.stringify({ id: "bad-grade-null", question_kind: "lesson", bot_question: "Where do you live?", expected_pattern: "I live in <city>", learner_message: "I live in Lima", gold_route: "answered", language: "en", gold_grade: null }),
    JSON.stringify({ id: "bad-grade-set", question_kind: "lesson", bot_question: "Where do you live?", expected_pattern: "I live in <city>", learner_message: "hace calor", gold_route: "off_topic", language: "es", gold_grade: "correct" }),
  ];
  const path = writeTemp("d.jsonl", lines);
  assert.throws(() => loadItems(path), /question_kind/);
  // point-by-point: each bad line is isolated (1-based line numbers in the file)
  const expectations: Array<[number, RegExp]> = [
    [3, /language/],
    [4, /secondary_route must differ/],
    [5, /'mixed' tag/],
    [6, /gold_grade/],
    [7, /gold_grade/],
  ];
  for (const [lineNo, pattern] of expectations) {
    assert.throws(() => loadItems(writeTemp(`bad-${lineNo}.jsonl`, [lines[lineNo - 1]])), pattern);
  }
});

test("load_items accepts graded mixed and null non-answers", () => {
  const path = writeTemp("ok.jsonl", [
    JSON.stringify({
      id: "mixed-1",
      question_kind: "lesson",
      bot_question: "Where do you live?",
      expected_pattern: "I live in <city>",
      learner_message: "I live in Lima pero no funciona la app",
      language: "mixed",
      gold_route: "needs_help",
      secondary_route: "answered",
      gold_grade: "correct", // the answer inside is kept and graded
      tags: ["mixed"],
    }),
    JSON.stringify({
      id: "pure-help",
      question_kind: "lesson",
      bot_question: "Where do you live?",
      expected_pattern: "I live in <city>",
      learner_message: "no funciona, ayuda",
      language: "es",
      gold_route: "needs_help",
      gold_grade: null,
      tags: [],
    }),
  ]);
  const items = loadItems(path);
  assert.equal(items[0].gold_grade, "correct");
  assert.equal(items[0].has_answer_gold, "yes");
  assert.deepEqual(tasksForItem(items[0]), ["route", "has_answer", "grade"]);
  assert.equal(items[1].gold_grade, null);
  assert.deepEqual(tasksForItem(items[1]), ["route", "has_answer"]);

  // a mixed answered turn without a grade is invalid (the answer is kept)
  const row = JSON.parse(readFileSync(path, "utf-8").split("\n")[0]);
  row.gold_grade = null;
  assert.throws(
    () => loadItems(writeTemp("bad-mixed.jsonl", [JSON.stringify(row)])),
    /need a gold_grade/,
  );
});

test("Item tags default to empty and ids are strings", () => {
  const item = new Item("x", "survey", "q?", "hi", "off_topic");
  assert.deepEqual(item.tags, []);
  assert.equal(item.has_answer_gold, "no");
});
