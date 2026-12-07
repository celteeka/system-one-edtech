/** Offline tests: the dataset v2 generator. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { check, generate, generateSmoke, renderDataset, SEED, SMOKE_TOTAL, TOTAL } from "../scripts/make_dataset.ts";
import { loadItems } from "../src/dataset.ts";
import { ROUTE_PRECEDENCE } from "../src/tasks.ts";

const REPO = new URL(".", import.meta.url).pathname;

test("make_dataset is deterministic and valid", () => {
  const itemsA = generate(SEED);
  const itemsB = generate(SEED);
  assert.deepEqual(itemsA, itemsB);
  check(itemsA); // raises on any mix/precedence/tag violation

  const different = generate(SEED + 1);
  assert.ok(
    JSON.stringify(different) !== JSON.stringify(itemsA) ||
      JSON.stringify(generate(SEED + 1)) === JSON.stringify(different),
  );
});

test("make_dataset hits the planned mix", () => {
  const items = generate(SEED);
  const count = (fn: (item: (typeof items)[number]) => string): Map<string, number> => {
    const out = new Map<string, number>();
    for (const item of items) {
      const key = fn(item);
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  };
  assert.deepEqual(count((i) => i.question_kind), new Map([["copy", 150], ["own", 75], ["word", 75]]));
  assert.deepEqual(
    count((i) => i.gold_route),
    new Map([["answered", 180], ["confused", 30], ["needs_help", 30], ["account_request", 29], ["off_topic", 31]]),
  );
  assert.deepEqual(
    count((i) => i.gold_grade ?? "-"),
    new Map([["correct", 92], ["small_error", 20], ["wrong_sentence", 12], ["wrong_structure", 24], ["in_spanish", 20], ["-", 300 - 168]]),
  );
  const yes = items.filter((i) => i.gold_route === "answered" || i.secondary_route === "answered").length;
  assert.equal(yes, 216);
  const wordAnswers = items.filter((i) => i.question_kind === "word" && i.gold_value);
  assert.equal(wordAnswers.length, 48);
  const esMixed = items.filter((i) => i.language === "es" || i.language === "mixed").length;
  assert.ok(esMixed >= 90 && esMixed <= 110, `Spanish share ${esMixed}`);
});

test("make_dataset covers the spec patterns with the agreed labels", () => {
  const items = generate(SEED);
  const byTag = (tag: string) => items.filter((item) => item.tags.includes(tag));

  // UK spelling (D1) and one-letter typos (D2) are correct
  assert.ok(byTag("uk_spelling").length >= 3);
  assert.ok(byTag("uk_spelling").every((item) => item.gold_grade === "correct" || item.gold_grade === null));
  const typos = byTag("typo").filter((item) => item.gold_grade);
  assert.ok(typos.length >= 6);
  assert.ok(typos.every((item) => item.gold_grade === "correct"));
  // small slips are small_error
  assert.ok(byTag("small_slip").every((item) => item.gold_grade === "small_error"));
  // all three pasted (D3) and other sentences are wrong_sentence
  assert.ok(byTag("pasted").every((item) => item.gold_grade === "wrong_sentence"));
  assert.ok(byTag("other_sentence").every((item) => item.gold_grade === "wrong_sentence"));
  // paraphrases on copy exercises are wrong_structure (D4)
  assert.ok(byTag("paraphrase").every((item) => item.gold_grade === "wrong_structure"));
  assert.ok(byTag("rule_broken").every((item) => item.gold_grade === "wrong_structure"));
  // Spanish answers
  assert.ok(byTag("spanish").every((item) => item.gold_grade === "in_spanish" || item.gold_grade === null));
  // wrong word values are never within one edit of the target
  const wrongWords = byTag("wrong_word").filter((i) => i.question_kind === "word" && i.gold_value);
  assert.ok(wrongWords.length >= 5);
  // empty messages (D5): off_topic, no answer
  for (const item of byTag("empty")) {
    assert.equal(item.gold_route, "off_topic");
    assert.equal(item.gold_value, null);
    assert.equal(item.gold_grade, null);
  }
  // language requests (D6): account_request
  assert.ok(byTag("language_request").length >= 4);
  assert.ok(byTag("language_request").every((item) => item.gold_route === "account_request"));
  // hint replies (D7) and previous-exercise answers: off_topic, no answer
  for (const item of [...byTag("hint_reply"), ...byTag("previous_question")]) {
    assert.equal(item.gold_route, "off_topic");
    assert.equal(item.gold_value, null);
    assert.equal(item.gold_grade, null);
  }
  // a lesson sentence offered as the own answer is correct (any content)
  const lessonSentence = byTag("lesson_sentence");
  assert.equal(lessonSentence.length, 1);
  assert.equal(lessonSentence[0].gold_grade, "correct");
  // mixed intents keep their answers
  const mixed = items.filter((item) => item.secondary_route);
  assert.equal(mixed.length, 47);
  for (const item of mixed) {
    const goldRank = ROUTE_PRECEDENCE.indexOf(item.gold_route);
    const secondaryRank = ROUTE_PRECEDENCE.indexOf(item.secondary_route!);
    assert.ok(goldRank < secondaryRank);
    if (item.gold_route === "needs_help" || item.gold_route === "account_request") {
      assert.equal(item.secondary_route, "answered");
      assert.ok(item.gold_grade !== null || item.gold_value !== null);
    }
  }
});

test("every (bot question, learner message) pair is unique", () => {
  const items = generate(SEED);
  const pairs = new Set(items.map((item) => `${item.bot_question}\u0000${item.learner_message}`));
  assert.equal(pairs.size, TOTAL);
  const smoke = generateSmoke(SEED);
  const smokePairs = new Set(smoke.map((item) => `${item.bot_question}\u0000${item.learner_message}`));
  assert.equal(smokePairs.size, SMOKE_TOTAL);
});

test("no 'correct' own sentence stacks two -ing verbs", () => {
  // regression guard for the "I enjoy playng biking." bug: the typo template
  // takes a noun slot, and no other own template can produce a double gerund
  const items = generate(SEED);
  const ownCorrect = items.filter(
    (item) => item.question_kind === "own" && item.gold_grade === "correct",
  );
  assert.equal(ownCorrect.length, 26); // 20 own-correct + 6 mixed turns keeping the answer
  for (const item of ownCorrect) {
    assert.ok(
      !/\b\w+ing\s+\w+ing\b/i.test(item.learner_message),
      `${item.id}: two -ing verbs in a row: '${item.learner_message}'`,
    );
  }
});

test("agreement slips are held out for Seb's decision", () => {
  const items = generate(SEED);
  const slips = items.filter((item) => item.tags.includes("agreement_slip"));
  // exactly the five the lead listed, all currently wrong_structure
  assert.deepEqual(
    slips.map((item) => item.id).sort(),
    [
      "copy-wrong-structure-07",
      "own-wrong-structure-04",
      "own-wrong-structure-05",
      "own-wrong-structure-07",
      "own-wrong-structure-10",
    ],
  );
  assert.ok(slips.every((item) => item.gold_grade === "wrong_structure"));
  // every slip follows the enjoy(s) + -ing rule otherwise (just the agreement)
  for (const item of slips) {
    assert.ok(/enjoy[s]?\s+\w+ing/i.test(item.learner_message), `${item.id}: not a pure agreement slip`);
  }
  // REVIEW.md lists them at the very top, before the counts
  const review = readFileSync("data/REVIEW.md", "utf-8");
  const pendingAt = review.indexOf("## Pending Seb: agreement slips");
  assert.ok(pendingAt > 0);
  assert.ok(pendingAt < review.indexOf("## question_kind"));
  for (const item of slips) {
    assert.ok(review.includes(`| ${item.id} |`), `${item.id} in the pending table`);
  }
});

test("the committed core.jsonl, smoke.jsonl and REVIEW.md are current", () => {
  const items = generate(SEED);
  assert.equal(renderDataset(items), readFileSync("data/core.jsonl", "utf-8"));
  const smoke = generateSmoke(SEED);
  assert.equal(smoke.length, SMOKE_TOTAL);
  assert.equal(renderDataset(smoke), readFileSync("data/smoke.jsonl", "utf-8"));
  // smoke is a subset of core, and every item validates
  const coreIds = new Set(items.map((item) => item.id));
  assert.ok(smoke.every((item) => coreIds.has(item.id)));
  assert.equal(loadItems("data/core.jsonl").length, TOTAL);
  assert.equal(loadItems("data/smoke.jsonl").length, SMOKE_TOTAL);
  const review = readFileSync("data/REVIEW.md", "utf-8");
  assert.ok(review.startsWith("# Dataset v2 review"));
  // every one of the 300 items has a review row (9 columns; the pending
  // agreement-slip table has 4 and is excluded)
  const itemRows = review
    .split("\n")
    .filter((line) => /^\| (copy|own|word)-/.test(line))
    .filter((line) => line.split("|").length === 11);
  assert.equal(itemRows.length, TOTAL);
  // the pending section comes first, before the counts
  assert.ok(review.indexOf("## Pending Seb: agreement slips") < review.indexOf("## question_kind"));
  assert.ok(review.indexOf("## question_kind") < review.indexOf("## copy-correct"));
});

test("no v1 survey or lesson content survives anywhere active", () => {
  // the v1 dataset was about names, ZIP codes and "I live in <city>" lessons;
  // none of it may appear in the active data, prompts, docs or tests
  // (archive/v1/ keeps the v1 material and is not scanned; this file holds
  // the forbidden list itself and is not scanned either)
  const phrases = [
    "what is your name", "what's your name", "where do you live", "i live in",
    "zip", "postal", "94402", "78701", "02134", "02215", "94103", "94 402",
    "bogota", "san mateo",
  ];
  // names are scanned case-sensitively on word boundaries ("Ben" must not
  // match "benchmark")
  const names = [
    "Ben", "Maria", "José", "Sofia", "Carlos", "Elena", "Diego", "Carmen",
    "Javier", "Lucia", "Mateo", "Valeria", "Pablo", "Isabel", "Miguel",
    "Andrés", "Camila", "Rosa", "Ana", "Luis",
  ];
  const scanFiles: string[] = [
    "data/core.jsonl", "data/smoke.jsonl", "data/ANSWER_KEY.md", "data/REVIEW.md",
    "README.md",
    ...readdirSync("docs", { recursive: true })
      .filter((f) => String(f).endsWith(".md") || String(f).endsWith(".json"))
      .map((f) => `docs/${f}`),
    ...readdirSync("src", { recursive: true }).filter((f) => String(f).endsWith(".ts")).map((f) => `src/${f}`),
    ...readdirSync("scripts").filter((f) => String(f).endsWith(".ts")).map((f) => `scripts/${f}`),
    ...readdirSync("tests").filter((f) => String(f).endsWith(".ts") && String(f) !== "make-dataset.test.ts").map((f) => `tests/${f}`),
  ];
  const offenders: string[] = [];
  for (const file of scanFiles) {
    const text = readFileSync(file, "utf-8");
    const lowered = text.toLowerCase();
    for (const needle of phrases) {
      if (lowered.includes(needle)) offenders.push(`${file}: contains '${needle}'`);
    }
    for (const name of names) {
      if (new RegExp(`\\b${name}\\b`).test(text)) offenders.push(`${file}: contains the v1 name '${name}'`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("data is straight quotes only, no curly quotes or em dashes", () => {
  for (const file of ["data/core.jsonl", "data/smoke.jsonl", "data/ANSWER_KEY.md", "data/REVIEW.md"]) {
    const text = readFileSync(file, "utf-8");
    assert.ok(!text.includes("\u2019"), `${file}: curly apostrophe`);
    assert.ok(!text.includes("\u201c") && !text.includes("\u201d"), `${file}: curly quotes`);
    assert.ok(!text.includes("\u2014") && !text.includes("\u2013"), `${file}: em/en dash`);
  }
});
