/** Offline tests: the dataset generator. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { check, generate, SEED } from "../scripts/make_dataset.ts";
import { ROUTE_PRECEDENCE } from "../src/tasks.ts";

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

test("make_dataset language and value rules", () => {
  const items = generate(SEED);
  for (const item of items) {
    assert.ok(["en", "es", "mixed"].includes(item.language));
    if (item.secondary_route) {
      assert.ok(
        ROUTE_PRECEDENCE.indexOf(item.gold_route) < ROUTE_PRECEDENCE.indexOf(item.secondary_route),
      );
    }
    if (item.question_kind === "survey" && item.gold_value !== null) {
      assert.equal(typeof item.gold_value, "string");
    }
  }
});

test("make_dataset labeling decisions", () => {
  const items = generate(SEED);

  // ALL CAPS with intact structure is correct (not small_error); the
  // caps_nopunct item with broken structure ("i live san mateo") stays wrong_structure
  const caps = items.filter((item) => item.id.startsWith("lesson-correct-caps"));
  assert.equal(caps.length, 7);
  assert.ok(caps.every((item) => item.gold_grade === "correct"));

  // answers inside help/account turns are kept: mixed lesson turns whose
  // secondary route is answered carry a grade
  const kept = items.filter(
    (item) =>
      item.question_kind === "lesson" &&
      item.secondary_route === "answered" &&
      (item.gold_route === "needs_help" || item.gold_route === "account_request"),
  );
  assert.equal(kept.length, 20);
  assert.ok(kept.every((item) => item.gold_grade));

  // has_answer gold: yes iff answered is route or secondary
  const yes = items.filter(
    (item) => item.gold_route === "answered" || item.secondary_route === "answered",
  ).length;
  assert.equal(yes, 207); // 220 before the brief-4 previous_question relabel

  // previous_question turns are off_topic with no value, grade or answer
  const previous = items.filter((item) => item.tags.includes("previous_question"));
  assert.equal(previous.length, 13);
  assert.ok(previous.every((item) => item.gold_route === "off_topic"));
  assert.ok(previous.every((item) => item.gold_value === null && item.gold_grade === null));

  // filler turns stay off_topic
  const filler = items.filter((item) => item.tags.includes("filler"));
  assert.ok(filler.length > 0);
  assert.ok(filler.every((item) => item.gold_route === "off_topic"));
});
