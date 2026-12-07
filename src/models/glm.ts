/** GLM-5.3 adapter: the same three tasks via prompts asking for JSON.
 *
 * The baseline runs on Fireworks (OpenAI-compatible chat completions) because
 * GLM is not available on the Cloudflare Workers Free plan; the transport
 * stays pluggable, so the same adapter can point back at Workers AI
 * (@cf/zai-org/glm-5.3) - both speak the OpenAI chat-completions shape.
 *
 * The base variant ("glm") uses response_format json_object; parse failures
 * are recorded as failures, never silently retried. The logprobs variant
 * ("glm-logprobs") asks for the bare label word and derives label
 * probabilities from the first generated token's top_logprobs.
 */

import type { CallResult } from "../client.ts";
import type { Item } from "../dataset.ts";
import { pyReprList, pyTypeName, stripChars } from "../pyjson.ts";
import { Adapter, makeTaskResult, type ClientLike, type TaskResult } from "./base.ts";
import { EXTRACT, GRADE, HAS_ANSWER, HAS_ANSWER_LABELS, LABELS, ROUTE } from "../tasks.ts";

export const FIREWORKS_MODEL_ID = "accounts/fireworks/models/glm-5p3";
export const WORKERS_MODEL_ID = "@cf/zai-org/glm-5.3";
// Confirmed by the researcher: Fireworks takes the OpenAI-style parameter.
export const REASONING_PARAM: Record<string, unknown> = { reasoning_effort: "low" };
export const TOP_LOGPROBS = 5;

export const SYSTEM_JSON =
  "You are a careful assistant for an English course for Spanish speakers. " +
  "Reply with JSON only.";
export const SYSTEM_WORD =
  "You are a careful assistant for an English course for Spanish speakers. " +
  "Reply with the label word only.";

export const ROUTE_INSTRUCTIONS = `Classify the learner's message in this English-course chat turn.

Bot question: {bot_question}
Learner message: {learner_message}

Labels:
- answered: the learner answers the bot's question, in English or in Spanish
- confused: the learner is confused, e.g. asks what a word means or says they do not understand
- needs_help: the learner asks for help or reports that something does not work
- account_request: the learner asks about progress, certificates, their account or the platform
- off_topic: the message is unrelated to the bot's question, or answers a different (e.g. an earlier) question
`;

export const GRADE_INSTRUCTIONS = `Grade the learner's answer to the bot's lesson exercise.

Bot question: {bot_question}
Expected answer: "{expected_pattern}"
Lesson rule: the verb after enjoy/enjoys takes -ing.
Learner message: {learner_message}

Labels:
- correct: copies the expected sentence (copy exercises), or follows enjoy(s) + verb-ing with the learner's own content; case, spacing, final punctuation, UK spelling and a one-letter typo do not matter
- small_error: follows the rule with one small slip: a dropped small word or a singular/plural slip
- wrong_sentence: a different sentence from the lesson text, or more than one sentence pasted (copy exercises)
- wrong_structure: breaks the enjoy(s) + verb-ing rule, or paraphrases instead of copying (copy exercises)
- in_spanish: answers the question but in Spanish
`;

export const HAS_ANSWER_INSTRUCTIONS = `Decide whether the learner's message contains an answer to the bot's question.

Bot question: {bot_question}
Learner message: {learner_message}

An answer must be to the bot's current question, in English or in Spanish;
an answer to a different or earlier question does not count. Confusion
(e.g. asking what a word means), help requests (e.g. reporting that
something does not work), account or platform requests (progress,
certificates) and unrelated messages do not count.

Labels:
- yes: the message contains an answer to the bot's question
- no: the message does not contain an answer
`;

export const EXTRACT_INSTRUCTIONS = `The bot asked the learner an exercise question in an English course.

Exercise question: "{bot_question}"
Learner reply: "{learner_message}"

Extract the learner's answer to the exercise question (for the word exercise:
the single word they texted) as a short string, or null if the reply does not
give it.
`;

/** str.format-style template: replace {key} for each known slot. */
export function formatTemplate(template: string, slots: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(slots)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

/** Parse a JSON object; tolerate surrounding prose by taking the outer {}. */
export function parseJsonObject(content: string): Record<string, unknown> {
  const text = content.trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (firstError) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw firstError;
    parsed = JSON.parse(text.slice(start, end + 1));
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SyntaxError("JSON output is not an object");
  }
  return parsed as Record<string, unknown>;
}

/** Derive a label distribution from top_logprobs.
 *
 * Looks at the first few generated token positions; at each, sums the
 * probability mass of candidate tokens that start one of the labels, then
 * normalizes over that mass. Approximate: top_logprobs may not cover every
 * label, and a multi-token label only exposes its first token.
 */
export function labelProbabilitiesFromLogprobs(
  contentLogprobs: any[],
  labels: readonly string[],
  maxPositions = 3,
): Record<string, number> | null {
  for (const position of contentLogprobs.slice(0, maxPositions)) {
    const masses: Record<string, number> = {};
    for (const label of labels) masses[label] = 0.0;
    for (const candidate of position?.top_logprobs || []) {
      const token = stripChars(String(candidate?.token ?? "").trim(), "\"'`,.").toLowerCase();
      if (!token) continue;
      const matches = labels.filter(
        (label) => label.startsWith(token) || token.startsWith(label),
      );
      if (matches.length === 1) {
        // skip ambiguous prefixes
        masses[matches[0]] +=
          typeof candidate?.logprob === "number" ? Math.exp(candidate.logprob) : Math.exp(-Infinity);
      }
    }
    let total = 0.0;
    for (const label of labels) total += masses[label];
    if (total > 0.0) {
      const out: Record<string, number> = {};
      for (const label of labels) out[label] = masses[label] / total;
      return out;
    }
  }
  return null;
}

/** Where the model's reasoning came back, so results can record it. */
function reasoningInfo(choice: any): Record<string, unknown> {
  const message = choice?.message || {};
  const reasoningContent = message.reasoning_content;
  if (reasoningContent) {
    return {
      reasoning_in: "reasoning_content",
      reasoning_chars: [...String(reasoningContent)].length,
    };
  }
  const content = String(message.content ?? "");
  if (content.includes("<think>")) {
    return { reasoning_in: "content", reasoning_chars: [...content].length };
  }
  return { reasoning_in: null, reasoning_chars: 0 };
}

interface GLMOptions {
  name?: string;
  model_id?: string;
  provider?: string;
  use_logprobs?: boolean;
}

export class GLMAdapter extends Adapter {
  readonly tasks = new Set([ROUTE, HAS_ANSWER, EXTRACT, GRADE]);
  readonly name: string;
  readonly model_id: string;
  readonly provider: string;
  readonly use_logprobs: boolean;

  constructor(client: ClientLike, options: GLMOptions = {}) {
    super();
    this.client = client;
    this.name = options.name ?? "glm";
    this.model_id = options.model_id ?? FIREWORKS_MODEL_ID;
    this.provider = options.provider ?? "fireworks";
    this.use_logprobs = options.use_logprobs ?? false;
  }

  get settings(): Record<string, unknown> {
    return {
      provider: this.provider,
      model: this.model_id,
      temperature: 0.0,
      response_format: this.use_logprobs ? null : "json_object",
      logprobs: this.use_logprobs,
      top_logprobs: this.use_logprobs ? TOP_LOGPROBS : null,
      ...REASONING_PARAM,
    };
  }

  /** One chat completion; returns [content, choice, call]. */
  private async chat(
    system: string,
    user: string,
    wantLogprobs: boolean,
  ): Promise<[string | null, any, CallResult]> {
    const payload: Record<string, unknown> = {
      model: this.model_id,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.0,
      ...REASONING_PARAM,
    };
    if (wantLogprobs) {
      payload.logprobs = true;
      payload.top_logprobs = TOP_LOGPROBS;
    } else {
      payload.response_format = { type: "json_object" };
    }
    const call = await this.client.run(this.model_id, payload);
    const choice = ((call.raw.choices as any[]) || [{}])[0];
    const message = choice?.message || {};
    return [message.content ?? null, choice, call];
  }

  private async classify(
    item: Item,
    task: string,
    userBody: string,
    labels: readonly string[],
  ): Promise<TaskResult> {
    if (this.use_logprobs) {
      // Bare label word, so the first generated token carries the label mass.
      const [content, choice, call] = await this.chat(
        SYSTEM_WORD,
        userBody + "\nReply with the label word only.",
        true,
      );
      const label = stripChars(String(content ?? "").trim(), "\"'`,.").toLowerCase();
      const probabilities = labelProbabilitiesFromLogprobs(
        (choice?.logprobs || {}).content || [],
        labels,
      );
      const ok = labels.includes(label);
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task, item_id: item.id },
        {
          prediction: ok ? label : null,
          probabilities,
          raw: call.raw,
          latency_ms: call.latency_ms,
          total_latency_ms: call.total_latency_ms,
          usage: call.usage,
          error: ok
            ? null
            : `parse_failure: expected one of ${pyReprList(labels)}, got '${label.slice(0, 60)}'`,
          extras: { finish_reason: choice?.finish_reason ?? null, ...reasoningInfo(choice) },
          attempts: call.attempts,
        },
      );
    }

    const [content, choice, call] = await this.chat(
      SYSTEM_JSON,
      userBody + '\nReply with JSON only: {"label": "<label>"}',
      false,
    );
    const base = {
      raw: call.raw,
      latency_ms: call.latency_ms,
      total_latency_ms: call.total_latency_ms,
      usage: call.usage,
      extras: { finish_reason: choice?.finish_reason ?? null, ...reasoningInfo(choice) },
      attempts: call.attempts,
    };
    let parsed: Record<string, unknown>;
    try {
      parsed = parseJsonObject(String(content ?? ""));
    } catch (exc) {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task, item_id: item.id },
        { ...base, prediction: null, error: `parse_failure: ${(exc as Error).message}` },
      );
    }
    const label = parsed.label;
    if (!labels.includes(label as string)) {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task, item_id: item.id },
        {
          ...base,
          prediction: null,
          error: `invalid_label: '${String(label).slice(0, 80)}'`,
        },
      );
    }
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task, item_id: item.id },
      { ...base, prediction: String(label) },
    );
  }

  async route(item: Item): Promise<TaskResult> {
    return this.classify(
      item,
      ROUTE,
      formatTemplate(ROUTE_INSTRUCTIONS, {
        bot_question: item.bot_question,
        learner_message: item.learner_message,
      }),
      LABELS[ROUTE],
    );
  }

  async has_answer(item: Item): Promise<TaskResult> {
    return this.classify(
      item,
      HAS_ANSWER,
      formatTemplate(HAS_ANSWER_INSTRUCTIONS, {
        bot_question: item.bot_question,
        learner_message: item.learner_message,
      }),
      HAS_ANSWER_LABELS,
    );
  }

  async grade(item: Item): Promise<TaskResult> {
    if (item.gold_grade === null) {
      throw new Error(
        `${this.name}: item ${item.id} has no grade to assess (gold_grade is null)`,
      );
    }
    return this.classify(
      item,
      GRADE,
      formatTemplate(GRADE_INSTRUCTIONS, {
        bot_question: item.bot_question,
        expected_pattern: item.expected_pattern ?? "",
        learner_message: item.learner_message,
      }),
      LABELS[GRADE],
    );
  }

  async extract(item: Item): Promise<TaskResult> {
    // Free-text extraction has no label set, so the logprobs variant adds
    // nothing here: both variants use the JSON path.
    const user =
      formatTemplate(EXTRACT_INSTRUCTIONS, {
        bot_question: item.bot_question,
        learner_message: item.learner_message,
      }) + '\nReply with JSON only: {"value": <string or null>}';
    const [content, choice, call] = await this.chat(SYSTEM_JSON, user, false);
    const base = {
      raw: call.raw,
      latency_ms: call.latency_ms,
      total_latency_ms: call.total_latency_ms,
      usage: call.usage,
      extras: { finish_reason: choice?.finish_reason ?? null, ...reasoningInfo(choice) },
      attempts: call.attempts,
    };
    let parsed: Record<string, unknown>;
    try {
      parsed = parseJsonObject(String(content ?? ""));
    } catch (exc) {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
        { ...base, prediction: null, error: `parse_failure: ${(exc as Error).message}` },
      );
    }
    if (!("value" in parsed)) {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
        { ...base, prediction: null, error: "invalid_value: no 'value' key" },
      );
    }
    const value = parsed.value;
    if (value !== null && typeof value !== "string" && typeof value !== "number") {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
        {
          ...base,
          prediction: null,
          error: `invalid_value: expected string or null, got ${pyTypeName(value)}`,
        },
      );
    }
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
      { ...base, prediction: value === null ? null : String(value) },
    );
  }
}
