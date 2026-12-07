/** The strict-match baseline: what many LMSs do today, for $0 and no network.
 *
 * Grading (copy only): trim the message, lowercase it, drop one final
 * period, then exact-match against the item's pipe-separated accepted
 * answers. A match grades `correct`; anything else is not acceptable (this
 * baseline cannot output the other labels, so it is scored on acceptance).
 * Own sentences get no output at all (counted as not acceptable).
 * Word extraction: the whole trimmed lowercase message is the value.
 * It does not route.
 */

import type { Item } from "../dataset.ts";
import { Adapter, makeTaskResult, type TaskResult } from "./base.ts";
import { EXTRACT, GRADE } from "../tasks.ts";

export const STRICT_NAME = "strict";

/** The strict normalization: trim, lowercase, drop one final period. */
export function strictNormalize(message: string): string {
  let value = message.trim().toLowerCase();
  if (value.endsWith(".")) value = value.slice(0, -1);
  return value.trim();
}

export class StrictAdapter extends Adapter {
  readonly name = STRICT_NAME;
  readonly model_id = "strict";
  readonly tasks = new Set([GRADE, EXTRACT]);
  readonly client = {
    run(): Promise<never> {
      return Promise.reject(new Error("the strict baseline makes no API calls"));
    },
  };

  get settings(): Record<string, unknown> {
    return {
      provider: "none",
      model: "strict",
      cost_usd_per_call: 0,
      matching: "trim, lowercase, drop the final period, exact match",
      copy: "correct if the message matches an accepted answer, else not acceptable",
      own: "no output (counted as not acceptable)",
      word: "the whole trimmed lowercase message as the value",
    };
  }

  supports(task: string): boolean {
    return this.tasks.has(task);
  }

  async grade(item: Item): Promise<TaskResult> {
    if (item.question_kind === "own") {
      return makeTaskResult(
        { model: this.name, model_id: this.model_id, task: GRADE, item_id: item.id },
        { error: "no_output: strict cannot grade own sentences" },
      );
    }
    const accepted = (item.accepted ?? "")
      .split("|")
      .filter((entry) => entry.length > 0)
      .map(strictNormalize);
    const value = strictNormalize(item.learner_message);
    const matched = accepted.includes(value);
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task: GRADE, item_id: item.id },
      {
        prediction: matched ? "correct" : null,
        error: matched ? null : "no_match: not one of the accepted answers",
        latency_ms: 0.0,
        total_latency_ms: 0.0,
        attempts: 0,
        extras: { normalized_message: value, accepted },
      },
    );
  }

  async extract(item: Item): Promise<TaskResult> {
    const value = strictNormalize(item.learner_message);
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task: EXTRACT, item_id: item.id },
      {
        prediction: value.length > 0 ? value : null,
        error: value.length > 0 ? null : "no_output: empty message",
        latency_ms: 0.0,
        total_latency_ms: 0.0,
        attempts: 0,
        extras: { normalized_message: value },
      },
    );
  }

  async has_answer(_item: Item): Promise<TaskResult> {
    throw new Error(`${this.name} does not route and does not answer has_answer`);
  }

  async route(_item: Item): Promise<TaskResult> {
    throw new Error(`${this.name} does not route`);
  }

  async evaluate(item: Item, tasks: readonly string[]): Promise<Record<string, TaskResult>> {
    const unsupported = tasks.filter((task) => !this.supports(task));
    if (unsupported.length > 0) {
      throw new Error(`${this.name} does not support tasks [${unsupported.map((t) => `'${t}'`).join(", ")}]`);
    }
    const out: Record<string, TaskResult> = {};
    for (const task of tasks) {
      out[task] = task === GRADE ? await this.grade(item) : await this.extract(item);
    }
    return out;
  }
}
