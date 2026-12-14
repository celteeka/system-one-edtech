/** Clef adapter: route, has_answer and grade as decision questions.
 *
 * By default each task is asked in its own request (variants are registered
 * as "clef" / "clef-flash"). The bundled variants ("clef-bundled" /
 * "clef-flash-bundled") keep the original behavior of asking route+grade in
 * a single call; has_answer is always its own call.
 */

import type { CallResult } from "../client.ts";
import type { Item } from "../dataset.ts";
import { Adapter, makeTaskResult, type ClientLike, type TaskResult } from "./base.ts";
import { GRADE, HAS_ANSWER, HAS_ANSWER_LABELS, ROUTE } from "../tasks.ts";
import {
  HAS_ANSWER_FALSE,
  HAS_ANSWER_FRAMING,
  HAS_ANSWER_TRUE,
  ROUTE_PRECEDENCE_RULE,
  routeCriteria,
} from "../definitions.ts";

export const MODEL_IDS: Record<string, string> = {
  clef: "@cf/cloudflare/clef",
  "clef-flash": "@cf/cloudflare/clef-flash",
};
const SELECTORS: Record<string, string> = { clef: "clef", "clef-flash": "clef-flash" };

// Route definitions v2 (2026-12-07): the criteria text is the shared
// source of truth in src/definitions.ts, so the models read exactly the
// words the answer key uses.
export const ROUTE_QUESTION = {
  type: "choice",
  instructions:
    "Classify the learner's message in this English-course chat turn. " + ROUTE_PRECEDENCE_RULE,
  criteria: routeCriteria(),
} as const;

// A noul is Clef's yes/no question type: it returns the probability that the
// answer is yes, which maps directly onto the has_answer task.
export const HAS_ANSWER_QUESTION = {
  type: "noul",
  instructions:
    "Does the learner's message contain an attempt at the current exercise? " + HAS_ANSWER_FRAMING,
  criteria: {
    true: HAS_ANSWER_TRUE,
    false: HAS_ANSWER_FALSE,
  },
} as const;

export function gradeQuestion(expectedPattern: string) {
  return {
    type: "choice",
    instructions:
      "Grade the learner's answer to the bot's lesson exercise against the " +
      `expected answer "${expectedPattern}". The lesson rule: the verb after ` +
      "enjoy/enjoys takes -ing.",
    criteria: {
      correct:
        "Copies the expected sentence, or (own sentences) follows enjoy(s) + verb-ing with the learner's own content. Case, spacing, final punctuation, UK spelling and a one-letter typo still count.",
      small_error:
        "Follows the rule with one small slip: a dropped small word or a singular/plural slip.",
      wrong_sentence:
        "A different sentence from the lesson text, or more than one sentence pasted (copy exercises).",
      wrong_structure:
        "Breaks the enjoy(s) + verb-ing rule, or paraphrases instead of copying (copy exercises).",
      in_spanish: "Answers the question but in Spanish.",
    },
  };
}

function removeSuffix(s: string, suffix: string): string {
  return s.endsWith(suffix) ? s.slice(0, s.length - suffix.length) : s;
}

export class ClefAdapter extends Adapter {
  readonly tasks = new Set([ROUTE, HAS_ANSWER, GRADE]);
  readonly name: string;
  readonly model_id: string;
  readonly selector: string;
  readonly bundled: boolean;

  constructor(
    name: string,
    client: ClientLike,
    options: { bundled?: boolean } = {},
  ) {
    super();
    this.name = name;
    this.client = client;
    const base = removeSuffix(name, "-bundled");
    this.model_id = MODEL_IDS[base];
    this.selector = SELECTORS[base];
    this.bundled = options.bundled ?? false;
  }

  get settings(): Record<string, unknown> {
    return {
      provider: "cloudflare-workers",
      model: this.model_id,
      bundled_questions: this.bundled,
    };
  }

  private state(item: Item): Record<string, unknown> {
    const state: Record<string, unknown> = {
      bot_question: item.bot_question,
      learner_message: item.learner_message,
    };
    if (item.expected_pattern) state.expected_pattern = item.expected_pattern;
    return state;
  }

  private ask(item: Item, questions: Record<string, unknown>): Promise<CallResult> {
    return this.client.run(this.model_id, {
      model: this.selector,
      state: this.state(item),
      questions,
    });
  }

  private toResult(
    item: Item,
    task: string,
    questionId: string,
    answers: Record<string, any>,
    call: CallResult,
  ): TaskResult {
    const answer = answers[questionId] || {};
    const prediction = answer.choice ?? null;
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task, item_id: item.id },
      {
        prediction,
        probabilities: answer.probabilities ?? null,
        raw: call.raw,
        latency_ms: call.latency_ms,
        total_latency_ms: call.total_latency_ms,
        usage: call.usage,
        error: prediction ? null : `missing_answer:${questionId}`,
        extras: { confidence: answer.confidence ?? null },
        attempts: call.attempts,
      },
    );
  }

  async route(item: Item): Promise<TaskResult> {
    const call = await this.ask(item, { route: ROUTE_QUESTION });
    return this.toResult(item, ROUTE, "route", (call.raw.answers as Record<string, any>) || {}, call);
  }

  /** has_answer is always its own call, as a noul (yes/no) question. */
  async has_answer(item: Item): Promise<TaskResult> {
    const call = await this.ask(item, { has_answer: HAS_ANSWER_QUESTION });
    const answer = ((call.raw.answers as Record<string, any>) || {}).has_answer || {};
    const pYes = answer.noul;
    let prediction: string | null = null;
    let probabilities: Record<string, number> | null = null;
    // Python isinstance(p, (int, float)) also accepts bool (bool subclasses int).
    if (typeof pYes === "number" || typeof pYes === "boolean") {
      const p = Number(pYes);
      prediction = p >= 0.5 ? "yes" : "no";
      probabilities = { yes: p, no: 1.0 - p };
    }
    return makeTaskResult(
      { model: this.name, model_id: this.model_id, task: HAS_ANSWER, item_id: item.id },
      {
        prediction,
        probabilities,
        raw: call.raw,
        latency_ms: call.latency_ms,
        total_latency_ms: call.total_latency_ms,
        usage: call.usage,
        error: prediction ? null : "missing_answer:has_answer",
        extras: { p_yes: pYes ?? null },
        attempts: call.attempts,
      },
    );
  }

  async grade(item: Item): Promise<TaskResult> {
    if (!item.expected_pattern) {
      throw new Error(`${this.name}: item ${item.id} has no expected_pattern to grade`);
    }
    const call = await this.ask(item, { grade: gradeQuestion(item.expected_pattern) });
    return this.toResult(item, GRADE, "grade", (call.raw.answers as Record<string, any>) || {}, call);
  }

  /** Default: one call per task (base Adapter behavior). Bundled
   * variants batch route+grade into one Clef call; has_answer is always
   * asked in its own call. */
  async evaluate(item: Item, tasks: readonly string[]): Promise<Record<string, TaskResult>> {
    if (!this.bundled) return super.evaluate(item, tasks);
    const unsupported = tasks.filter((task) => !this.supports(task));
    if (unsupported.length > 0) {
      throw new Error(`${this.name} does not support tasks [${unsupported.map((t) => `'${t}'`).join(", ")}]`);
    }
    if (tasks.includes(GRADE) && !item.expected_pattern) {
      throw new Error(`${this.name}: item ${item.id} has no expected_pattern to grade`);
    }
    const results: Record<string, TaskResult> = {};
    const batchable = tasks.filter((task) => task === ROUTE || task === GRADE);
    const questions: Record<string, unknown> = {};
    if (batchable.includes(ROUTE)) questions.route = ROUTE_QUESTION;
    if (batchable.includes(GRADE)) questions.grade = gradeQuestion(item.expected_pattern!);
    if (Object.keys(questions).length > 0) {
      const call = await this.ask(item, questions);
      const answers = (call.raw.answers as Record<string, any>) || {};
      for (const task of Object.keys(questions)) {
        results[task] = this.toResult(item, task, task, answers, call);
      }
    }
    if (tasks.includes(HAS_ANSWER)) {
      results[HAS_ANSWER] = await this.has_answer(item);
    }
    return results;
  }
}
