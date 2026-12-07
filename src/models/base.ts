/** Common result type and adapter interface. */

import type { Item } from "../dataset.ts";
import type { CallResult } from "../client.ts";

/** Anything that can perform model calls; the concrete clients and the
 * test FakeClient both satisfy it. */
export interface ClientLike {
  run(modelId: string, payload: unknown): Promise<CallResult>;
}

/** One (model, task, item) outcome.
 *
 * prediction: the predicted label or extracted value (null on failure).
 * probabilities: one probability per label when available, else null.
 * raw: the full model response as a dict.
 * extras: approach-specific fields (confidence, p_null, guess, ...).
 */
export interface TaskResult {
  model: string;
  model_id: string;
  task: string;
  item_id: string;
  prediction: string | null;
  probabilities: Record<string, number> | null;
  raw: Record<string, unknown>;
  latency_ms: number | null; // successful attempt only
  total_latency_ms: number | null; // including retries and backoff
  usage: Record<string, unknown>;
  error: string | null;
  extras: Record<string, unknown>;
  attempts: number; // HTTP attempts behind this result, including retries
}

export function makeTaskResult(
  required: Pick<TaskResult, "model" | "model_id" | "task" | "item_id">,
  rest: Partial<Omit<TaskResult, "model" | "model_id" | "task" | "item_id">> = {},
): TaskResult {
  return {
    prediction: null,
    probabilities: null,
    raw: {},
    latency_ms: null,
    total_latency_ms: null,
    usage: {},
    error: null,
    extras: {},
    attempts: 1,
    ...rest,
    ...required,
  };
}

/** One adapter per model/approach. Subclasses set name, model_id, tasks. */
export abstract class Adapter {
  abstract readonly name: string;
  abstract readonly model_id: string;
  abstract readonly tasks: ReadonlySet<string>;
  client!: ClientLike;

  /** Request settings used for every call; recorded in results. */
  get settings(): Record<string, unknown> {
    return { model: this.model_id };
  }

  supports(task: string): boolean {
    return this.tasks.has(task);
  }

  route(_item: Item): Promise<TaskResult> {
    return Promise.reject(new Error(`${this.name} does not support route`));
  }

  extract(_item: Item): Promise<TaskResult> {
    return Promise.reject(new Error(`${this.name} does not support extract`));
  }

  grade(_item: Item): Promise<TaskResult> {
    return Promise.reject(new Error(`${this.name} does not support grade`));
  }

  has_answer(_item: Item): Promise<TaskResult> {
    return Promise.reject(new Error(`${this.name} does not support has_answer`));
  }

  /** Run the requested tasks for one item. Default: one call per task.
   *
   * Adapters that can answer several tasks in a single API call
   * override this (see ClefAdapter).
   */
  async evaluate(item: Item, tasks: readonly string[]): Promise<Record<string, TaskResult>> {
    const unsupported = tasks.filter((task) => !this.supports(task));
    if (unsupported.length > 0) {
      throw new Error(`${this.name} does not support tasks [${unsupported.map((t) => `'${t}'`).join(", ")}]`);
    }
    const out: Record<string, TaskResult> = {};
    for (const task of tasks) {
      if (task === "route") out[task] = await this.route(item);
      else if (task === "has_answer") out[task] = await this.has_answer(item);
      else if (task === "extract") out[task] = await this.extract(item);
      else out[task] = await this.grade(item);
    }
    return out;
  }
}
