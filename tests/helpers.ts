/** Shared test fixtures for dataset v2 (the "enjoys + -ing" lesson). */

import { Item } from "../src/dataset.ts";
import type { CallResult } from "../src/client.ts";
import type { Row } from "../src/metrics.ts";

export const SENTENCE_1 = "She enjoys cooking for her neighbors.";
export const SENTENCE_2 = "She enjoys walking to work.";
export const SENTENCE_3 = "She enjoys learning new words.";
export const COPY_Q1 = "Text me the first sentence you see in the text.";
export const OWN_Q = "Now write your own sentence. What do you enjoy doing?";
export const WORD_Q = "Which word comes right after 'enjoys' in the second sentence? Text me one word.";

export function makeItem(overrides: Record<string, unknown> = {}): Item {
  const data: Record<string, unknown> = {
    id: "copy-1",
    question_kind: "copy",
    bot_question: COPY_Q1,
    expected_pattern: SENTENCE_1,
    learner_message: SENTENCE_1,
    gold_route: "answered",
    gold_grade: "correct",
    language: "en",
    tags: ["copy"],
    accepted: SENTENCE_1,
  };
  Object.assign(data, overrides);
  return new Item(
    String(data.id),
    String(data.question_kind),
    String(data.bot_question),
    String(data.learner_message),
    String(data.gold_route),
    data.language !== undefined ? String(data.language) : "en",
    (data.expected_pattern ?? null) as string | null,
    (data.gold_value ?? null) as string | null,
    (data.gold_grade ?? null) as string | null,
    (data.secondary_route ?? null) as string | null,
    (data.tags ?? []) as string[],
    (data.accepted ?? null) as string | null,
  );
}

export function makeWordItem(overrides: Record<string, unknown> = {}): Item {
  return makeItem({
    id: "word-1",
    question_kind: "word",
    bot_question: WORD_Q,
    expected_pattern: null,
    learner_message: "walking",
    gold_route: "answered",
    gold_value: "walking",
    gold_grade: null,
    accepted: "walking",
    tags: ["word"],
    ...overrides,
  });
}

export function makeRow(overrides: Record<string, unknown> = {}): Row {
  const row: Row = {
    model: "m",
    task: "grade",
    gold: "correct",
    prediction: null,
    probabilities: null,
    error: null,
    latency_ms: 10.0,
    tags: [],
  };
  Object.assign(row, overrides);
  return row;
}

/** Stands in for any client; captures payloads, returns canned output. */
export class FakeClient {
  raw: Record<string, unknown>;
  calls: Array<[string, Record<string, unknown>]> = [];

  constructor(raw: Record<string, unknown>) {
    this.raw = raw;
  }

  async run(modelId: string, payload: Record<string, unknown>): Promise<CallResult> {
    this.calls.push([modelId, payload]);
    return {
      raw: this.raw,
      latency_ms: 12.5,
      total_latency_ms: 12.5,
      usage: { input_tokens: 10, output_tokens: 5 },
      attempts: 1,
    };
  }
}

export function chatRaw(
  content: string,
  model = "glm-test",
  logprobs?: unknown,
): Record<string, unknown> {
  const choice: Record<string, unknown> = {
    message: { role: "assistant", content },
    finish_reason: "stop",
  };
  if (logprobs !== undefined) choice.logprobs = logprobs;
  return {
    id: "resp-1",
    model,
    choices: [choice],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

export function clefRaw(): Record<string, unknown> {
  return {
    model: "clef-test",
    answers: {
      route: {
        type: "choice",
        choice: "answered",
        probabilities: { answered: 0.9, confused: 0.1 },
        confidence: 0.9,
      },
      grade: {
        type: "choice",
        choice: "correct",
        probabilities: { correct: 0.8 },
        confidence: 0.8,
      },
      has_answer: { type: "noul", noul: 0.97 },
    },
    usage: { input_tokens: 10, output_tokens: 5 },
  };
}

export function clairicRaw(value: string): Record<string, unknown> {
  return {
    model: "clairic-27b",
    answers: { value: { type: "text", value, confidence: 0.9 } },
    truncated: false,
    usage: { input_tokens: 20, output_tokens: 4 },
  };
}
