/** The single source of truth for what each route label, has_answer and the
 * precedence rule mean (route definitions v2, 2026-12-07).
 *
 * Every model prompt - the Clef route criteria, the Clef has_answer noul
 * and the GLM label lists - builds its text from these strings, so every
 * model reads exactly the words the answer key uses (data/ANSWER_KEY.md).
 * The first v2 run (results/core-v2-20261207) used v1 wording that
 * contradicted the key on D3/D4/D6 (wrong attempts still count as attempts;
 * answers are kept inside account and settings requests; "change language"
 * is an account_request). The definitions were rewritten to match the key;
 * the labels themselves never changed. Both runs are kept.
 */

import { HAS_ANSWER_LABELS, ROUTE_LABELS, ROUTE_PRECEDENCE } from "./tasks.ts";

export const ROUTE_DEFINITIONS: Record<string, string> = {
  answered:
    "The learner attempts the current exercise, in English or Spanish, even if the attempt is wrong: misspelled, another sentence from the list, all sentences pasted, a different word, a paraphrase, or the rule broken. Grading decides whether it is right; routing only decides that it is an attempt.",
  confused:
    "The learner asks what a word or the exercise means, or says they do not understand.",
  needs_help:
    "The learner asks for help or reports that something does not work (audio, app, page, microphone).",
  account_request:
    "The learner asks about progress, certificates, their account, or settings such as changing the language ('change language', 'en espanol por favor').",
  off_topic:
    "The learner makes no attempt at the current exercise: a greeting, filler ('ok', 'si', a single character, a menu code), an empty message, a reply to the bot's own hint ('yes I did'), an answer to a previous exercise, or anything unrelated.",
};

/** The precedence rule, stated in every routing prompt, derived from the
 * order in src/tasks.ts so it can never drift. */
export const ROUTE_PRECEDENCE_RULE: string =
  `When a message has more than one intent, choose the first that applies: ` +
  `${ROUTE_PRECEDENCE.join(", ")}. For example, an attempt plus a progress ` +
  `question is account_request.`;

export const HAS_ANSWER_TRUE: string =
  "The message contains an attempt at the current exercise, as 'answered' defines it, even if the attempt is wrong and even when the message is mainly something else.";
export const HAS_ANSWER_FALSE: string =
  "The message contains no attempt at the current exercise: confusion, a help request, an account or settings request, a greeting, filler, an empty message, a reply to the bot's own hint, an answer to a previous exercise, or anything unrelated.";

/** One-sentence framing shared by the has_answer prompts. */
export const HAS_ANSWER_FRAMING: string =
  "An attempt is whatever 'answered' defines, even if it is wrong. It counts even when the message is mainly something else, and an attempt at a different or previous exercise does not count.";

/** Clef route criteria: {label: definition} in label-list order. */
export function routeCriteria(): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const label of ROUTE_LABELS) criteria[label] = ROUTE_DEFINITIONS[label];
  return criteria;
}

/** GLM label block for the route prompt. */
export function routeLabelLines(): string {
  return ROUTE_LABELS.map((label) => `- ${label}: ${ROUTE_DEFINITIONS[label]}`).join("\n");
}

/** GLM label block for the has_answer prompt. */
export function hasAnswerLabelLines(): string {
  return HAS_ANSWER_LABELS.map(
    (label) => `- ${label}: ${label === "yes" ? HAS_ANSWER_TRUE : HAS_ANSWER_FALSE}`,
  ).join("\n");
}
