/** Clairic adapter: extract as typed fields.
 *
 * Keeps Clairic's confidence, p_null and guess in TaskResult.extras.
 * The state is the learner message only, because text answer spans index
 * into the state string.
 *
 * For the word exercise the field spec asks for the one word the learner
 * texted in answer to the exercise question, or null when the reply does
 * not give one.
 */

import type { Item } from "../dataset.ts";
import { Adapter, makeTaskResult, type ClientLike, type TaskResult } from "./base.ts";
import { EXTRACT } from "../tasks.ts";

export const MODEL_IDS: Record<string, string> = {
  clairic: "@cf/cloudflare/clairic",
  "clairic-flash": "@cf/cloudflare/clairic-flash",
};
const SELECTORS: Record<string, string> = { clairic: "clairic", "clairic-flash": "clairic-flash" };

const EXTRA_KEYS = ["confidence", "p_null", "guess", "span", "valid", "failure_reason"] as const;

function fieldSpec(item: Item): Record<string, unknown> {
  return {
    type: "text",
    instructions:
      "The one word the learner texted as their answer to the exercise question " +
      `"${item.bot_question}", or null if the reply does not give one.`,
  };
}

export class ClairicAdapter extends Adapter {
  readonly tasks = new Set([EXTRACT]);
  readonly name: string;
  readonly model_id: string;
  readonly selector: string;

  constructor(name: string, client: ClientLike) {
    super();
    this.name = name;
    this.client = client;
    this.model_id = MODEL_IDS[name];
    this.selector = SELECTORS[name];
  }

  get settings(): Record<string, unknown> {
    return {
      provider: "cloudflare-workers",
      model: this.model_id,
    };
  }

  async extract(item: Item): Promise<TaskResult> {
    const call = await this.client.run(this.model_id, {
      model: this.selector,
      state: item.learner_message,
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
