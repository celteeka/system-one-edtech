/** Shared test fixtures, mirroring the Python tests' helpers. */

import { Item } from "../src/dataset.ts";
import type { CallResult } from "../src/client.ts";
import type { Row } from "../src/metrics.ts";

export function makeItem(overrides: Record<string, unknown> = {}): Item {
  const data: Record<string, unknown> = {
    id: "lesson-1",
    question_kind: "lesson",
    bot_question: "Where do you live?",
    expected_pattern: "I live in <city>",
    learner_message: "I live in San Mateo",
    gold_route: "answered",
    gold_grade: "correct",
    language: "en",
    tags: ["lesson"],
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
  );
}

export function makeRow(overrides: Record<string, unknown> = {}): Row {
  const row: Row = {
    model: "m",
    task: "route",
    gold: "answered",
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

export function zipItem(overrides: Record<string, unknown> = {}): Item {
  return makeItem({
    id: "z1",
    question_kind: "survey",
    bot_question: "What's your zip code?",
    learner_message: "It's 94 402",
    gold_route: "answered",
    expected_pattern: null,
    gold_grade: null,
    gold_value: "94402",
    language: "en",
    tags: ["zip"],
    ...overrides,
  });
}
