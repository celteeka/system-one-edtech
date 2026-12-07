/** Clairic adapter: extract as typed fields.
 *
 * Keeps Clairic's confidence, p_null and guess in TaskResult.extras.
 * The state is the learner message only, because text answer spans index
 * into the state string.
 *
 * The "-norm" variants (clairic-norm / clairic-flash-norm) preprocess the
 * learner message for zip questions only: spelled digits (English and
 * Spanish) are mapped to digits and spaces/dashes between digit groups are
 * collapsed, so "94 402" and "nine four four zero two" become "94402"
 * before extraction.
 */

import type { Item } from "../dataset.ts";
import { Adapter, makeTaskResult, type ClientLike, type TaskResult } from "./base.ts";
import { EXTRACT } from "../tasks.ts";

export const MODEL_IDS: Record<string, string> = {
  clairic: "@cf/cloudflare/clairic",
  "clairic-flash": "@cf/cloudflare/clairic-flash",
};
const SELECTORS: Record<string, string> = { clairic: "clairic", "clairic-flash": "clairic-flash" };

// Light per-question hints so Clairic's typed fields can do their job.
const ZIP_PATTERN = "^\\d{5}(-\\d{4})?$";

const EXTRA_KEYS = ["confidence", "p_null", "guess", "span", "valid", "failure_reason"] as const;

// Spelled digits, English and Spanish ("oh" as spoken zero).
const DIGIT_WORDS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4",
  five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  oh: "0",
  cero: "0", uno: "1", dos: "2", tres: "3", cuatro: "4",
  cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9",
};

/** Preprocess a learner message for zip extraction. Pure.
 *
 * Maps spelled digits (whole words, English and Spanish, case-insensitive)
 * to digits, then collapses spaces and dashes between digit groups:
 * "94 402" -> "94402", "nine four four zero two" -> "94402",
 * "nueve cuatro cero dos uno" -> "94021". Words that merely contain digit
 * words ("someone") are left alone.
 */
export function normalizeZipMessage(message: string): string {
  // Python: [A-Za-zÀ-ÿ]+ -> digit word if the whole match is one.
  let text = message.replace(/[A-Za-zÀ-ÿ]+/g, (match) => DIGIT_WORDS[match.toLowerCase()] ?? match);
  text = text.replace(/(?<=\d)[\s-]+(?=\d)/g, "");
  return text;
}

function isZipQuestion(item: Item): boolean {
  return item.bot_question.toLowerCase().includes("zip");
}

function fieldSpec(item: Item): Record<string, unknown> {
  const spec: Record<string, unknown> = {
    type: "text",
    instructions:
      "The learner's answer to the survey question " +
      `"${item.bot_question}" (for example their name or zip code), ` +
      "or null if the reply does not give it.",
  };
  if (isZipQuestion(item)) spec.pattern = ZIP_PATTERN;
  return spec;
}

export class ClairicAdapter extends Adapter {
  readonly tasks = new Set([EXTRACT]);
  readonly name: string;
  readonly model_id: string;
  readonly selector: string;
  readonly normalize_zip: boolean;

  constructor(
    name: string,
    client: ClientLike,
    options: { normalize_zip?: boolean } = {},
  ) {
    super();
    this.name = name;
    this.client = client;
    const base = name.endsWith("-norm") ? name.slice(0, name.length - "-norm".length) : name;
    this.model_id = MODEL_IDS[base];
    this.selector = SELECTORS[base];
    this.normalize_zip = options.normalize_zip ?? false;
  }

  get settings(): Record<string, unknown> {
    return {
      provider: "cloudflare-workers",
      model: this.model_id,
      normalize_zip: this.normalize_zip,
    };
  }

  async extract(item: Item): Promise<TaskResult> {
    let state = item.learner_message;
    let preprocessed = false;
    if (this.normalize_zip && isZipQuestion(item)) {
      state = normalizeZipMessage(state);
      preprocessed = true;
    }
    const call = await this.client.run(this.model_id, {
      model: this.selector,
      state,
      fields: { value: fieldSpec(item) },
    });
    const answer = ((call.raw.answers as Record<string, any>) || {}).value || {};
    const value = answer.value ?? null;
    const prediction = value === null ? null : String(value);
    let error: string | null = null;
    if (value === null && answer.failure_reason) {
      error = `extraction_failure:${answer.failure_reason}`;
    }
    const extras: Record<string, unknown> = {};
    for (const key of EXTRA_KEYS) {
      if (key in answer) extras[key] = answer[key];
    }
    if (preprocessed) extras.preprocessed_message = state;
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
      {
        prediction,
        probabilities: null,
        raw: call.raw,
        latency_ms: call.latency_ms,
        total_latency_ms: call.total_latency_ms,
        usage: call.usage,
        error,
        extras,
        attempts: call.attempts,
      },
    );
  }
}
