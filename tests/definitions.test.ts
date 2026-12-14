/** Offline tests: the shared route/has_answer definitions are the single
 * source every prompt builds from (route definitions v2, 2026-12-07). */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HAS_ANSWER_FALSE,
  HAS_ANSWER_FRAMING,
  HAS_ANSWER_TRUE,
  ROUTE_DEFINITIONS,
  ROUTE_PRECEDENCE_RULE,
  hasAnswerLabelLines,
  routeCriteria,
  routeLabelLines,
} from "../src/definitions.ts";
import { ROUTE_QUESTION, HAS_ANSWER_QUESTION } from "../src/models/clef.ts";
import { ROUTE_INSTRUCTIONS, HAS_ANSWER_INSTRUCTIONS } from "../src/models/glm.ts";
import { ROUTE_LABELS, ROUTE_PRECEDENCE } from "../src/tasks.ts";

test("the definitions cover every route label and match the key's decisions", () => {
  for (const label of ROUTE_LABELS) {
    assert.ok(ROUTE_DEFINITIONS[label], `definition for ${label}`);
  }
  assert.equal(Object.keys(ROUTE_DEFINITIONS).length, ROUTE_LABELS.length);
  // answered covers every kind of wrong attempt (D3, D4): routing only
  // decides that it is an attempt, grading decides whether it is right
  assert.ok(ROUTE_DEFINITIONS.answered.includes("even if the attempt is wrong"));
  assert.ok(ROUTE_DEFINITIONS.answered.includes("Grading decides"));
  // account_request covers settings and the language requests (D6)
  assert.ok(ROUTE_DEFINITIONS.account_request.includes("settings such as changing the language"));
  assert.ok(ROUTE_DEFINITIONS.account_request.includes("en espanol por favor"));
  // off_topic covers the empty message, hint replies and previous
  // exercises (D5, D7)
  assert.ok(ROUTE_DEFINITIONS.off_topic.includes("empty message"));
  assert.ok(ROUTE_DEFINITIONS.off_topic.includes("reply to the bot's own hint"));
  assert.ok(ROUTE_DEFINITIONS.off_topic.includes("answer to a previous exercise"));
  // the precedence rule is derived from the order in tasks.ts
  assert.ok(ROUTE_PRECEDENCE_RULE.includes(ROUTE_PRECEDENCE.join(", ")));
  assert.ok(ROUTE_PRECEDENCE_RULE.includes("attempt plus a progress question is account_request"));
});

test("has_answer definitions follow the key: attempts count, everything off_topic does not", () => {
  assert.ok(HAS_ANSWER_TRUE.includes("as 'answered' defines it"));
  assert.ok(HAS_ANSWER_TRUE.includes("even when the message is mainly something else"));
  assert.ok(HAS_ANSWER_FALSE.includes("no attempt at the current exercise"));
  assert.ok(HAS_ANSWER_FRAMING.includes("does not count"));
});

test("the Clef questions build from the shared definitions", () => {
  // route criteria are the definitions, word for word
  assert.deepEqual(ROUTE_QUESTION.criteria, routeCriteria());
  for (const label of ROUTE_LABELS) {
    assert.equal((ROUTE_QUESTION.criteria as Record<string, string>)[label], ROUTE_DEFINITIONS[label]);
  }
  assert.ok(String(ROUTE_QUESTION.instructions).includes(ROUTE_PRECEDENCE_RULE));
  // the has_answer noul carries the shared yes/no criteria
  assert.equal(HAS_ANSWER_QUESTION.criteria.true, HAS_ANSWER_TRUE);
  assert.equal(HAS_ANSWER_QUESTION.criteria.false, HAS_ANSWER_FALSE);
  assert.ok(String(HAS_ANSWER_QUESTION.instructions).includes(HAS_ANSWER_FRAMING));
});

test("the GLM prompts build from the shared definitions", () => {
  for (const label of ROUTE_LABELS) {
    assert.ok(ROUTE_INSTRUCTIONS.includes(`- ${label}: ${ROUTE_DEFINITIONS[label]}`));
  }
  assert.ok(ROUTE_INSTRUCTIONS.includes(ROUTE_PRECEDENCE_RULE));
  assert.ok(ROUTE_INSTRUCTIONS.includes("{bot_question}"));
  assert.ok(ROUTE_INSTRUCTIONS.includes("{learner_message}"));
  assert.ok(HAS_ANSWER_INSTRUCTIONS.includes(`- yes: ${HAS_ANSWER_TRUE}`));
  assert.ok(HAS_ANSWER_INSTRUCTIONS.includes(`- no: ${HAS_ANSWER_FALSE}`));
  assert.ok(HAS_ANSWER_INSTRUCTIONS.includes(HAS_ANSWER_FRAMING));
  // the label blocks are the shared builders
  assert.ok(ROUTE_INSTRUCTIONS.includes(routeLabelLines()));
  assert.ok(HAS_ANSWER_INSTRUCTIONS.includes(hasAnswerLabelLines()));
});
