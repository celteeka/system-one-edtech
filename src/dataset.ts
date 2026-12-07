/** JSONL dataset loading and validation (dataset v2: the "enjoys + -ing" lesson).
 *
 * Three exercise kinds, one lesson: `copy` (text me a sentence from the
 * text), `own` (write your own enjoy(s) + verb-ing sentence) and `word`
 * (text me the word after 'enjoys'). Copy and own are graded; word is
 * extracted. `accepted` carries the pipe-separated accepted answers a
 * strict-match LMS would configure: the target sentence for copy, the
 * accepted word for word, null for own (nothing to match strictly).
 */

import {
  EXTRACT,
  GRADE,
  HAS_ANSWER,
  LABELS,
  LANGUAGES,
  ROUTE,
  ROUTE_LABELS,
} from "./tasks.ts";
import { pyRepr, pyReprTuple } from "./pyjson.ts";
import { readFileSync } from "node:fs";

export const KINDS: readonly string[] = ["copy", "own", "word"];

export class Item {
  readonly id: string;
  readonly question_kind: string; // copy | own | word
  readonly bot_question: string;
  readonly learner_message: string; // may be empty (the empty-message item)
  readonly gold_route: string;
  readonly language: string; // en | es | mixed
  readonly expected_pattern: string | null; // copy: the target sentence; own: the rule; word: null
  readonly gold_value: string | null; // word only: the word given, lowercased; null when not given
  readonly gold_grade: string | null; // copy/own only; null when no answer inside
  readonly secondary_route: string | null; // second intent of a mixed item
  readonly tags: readonly string[];
  readonly accepted: string | null; // pipe-separated accepted answers (copy/word); null for own

  constructor(
    id: string,
    question_kind: string,
    bot_question: string,
    learner_message: string,
    gold_route: string,
    language: string = "en",
    expected_pattern: string | null = null,
    gold_value: string | null = null,
    gold_grade: string | null = null,
    secondary_route: string | null = null,
    tags: readonly string[] = [],
    accepted: string | null = null,
  ) {
    this.id = id;
    this.question_kind = question_kind;
    this.bot_question = bot_question;
    this.learner_message = learner_message;
    this.gold_route = gold_route;
    this.language = language;
    this.expected_pattern = expected_pattern;
    this.gold_value = gold_value;
    this.gold_grade = gold_grade;
    this.secondary_route = secondary_route;
    this.tags = tags;
    this.accepted = accepted;
  }

  /** Derived gold for the has_answer task: yes iff the turn carries an
   * answer (answered is the gold route or the secondary route). */
  get has_answer_gold(): string {
    const answered = this.gold_route === "answered" || this.secondary_route === "answered";
    return answered ? "yes" : "no";
  }

  /** The turn carries an answer (so extract/grade gold is filled). */
  get carries_answer(): boolean {
    return this.gold_route === "answered" || this.secondary_route === "answered";
  }
}

export function tasksForItem(item: Item): string[] {
  // Route and has_answer apply to every learner message. Word extraction and
  // copy/own grading run on every item with a non-null gold, so they are
  // measured independently of routing errors.
  const tasks = [ROUTE, HAS_ANSWER];
  if (item.question_kind === "word" && item.gold_value !== null) {
    tasks.push(EXTRACT);
  } else if (item.question_kind !== "word" && item.gold_grade !== null) {
    tasks.push(GRADE);
  }
  return tasks;
}

/** Load and validate a JSONL dataset; throws with file:line context. */
export function loadItems(path: string): Item[] {
  const items: Item[] = [];
  const text = readFileSync(path, "utf-8");
  const lines = text.split(/\r\n|\r|\n/);
  for (let lineNo = 1; lineNo <= lines.length; lineNo++) {
    const line = lines[lineNo - 1].trim();
    if (!line) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch (exc) {
      throw new ValueError(`${path}:${lineNo}: invalid JSON: ${(exc as Error).message}`);
    }
    items.push(buildItem(path, lineNo, data));
  }
  if (items.length === 0) throw new ValueError(`${path}: no items found`);
  return items;
}

export class ValueError extends Error {}

function buildItem(path: string, lineNo: number, data: Record<string, unknown>): Item {
  const where = `${path}:${lineNo}`;
  for (const key of ["id", "question_kind", "bot_question", "gold_route"]) {
    if (!data[key]) throw new ValueError(`${where}: missing or empty field ${pyRepr(key)}`);
  }
  // The learner message may legitimately be empty (the empty-message item).
  if (typeof data.learner_message !== "string") {
    throw new ValueError(`${where}: learner_message must be a string (it may be empty)`);
  }
  const kind = String(data.question_kind);
  if (!KINDS.includes(kind)) {
    throw new ValueError(
      `${where}: question_kind must be one of ${pyReprTuple(KINDS)}, got ${pyRepr(kind)}`,
    );
  }
  const goldRoute = String(data.gold_route);
  if (!ROUTE_LABELS.includes(goldRoute)) {
    throw new ValueError(
      `${where}: gold_route must be one of ${pyReprTuple(ROUTE_LABELS)}, got ${pyRepr(goldRoute)}`,
    );
  }
  const language = data.language === undefined ? "en" : String(data.language);
  if (!LANGUAGES.includes(language)) {
    throw new ValueError(
      `${where}: language must be one of ${pyReprTuple(LANGUAGES)}, got ${pyRepr(language)}`,
    );
  }
  const secondaryRoute =
    data.secondary_route === undefined ? null : (data.secondary_route as string | null);
  if (secondaryRoute !== null) {
    if (!ROUTE_LABELS.includes(secondaryRoute)) {
      throw new ValueError(
        `${where}: secondary_route must be one of ${pyReprTuple(ROUTE_LABELS)} or null, ` +
          `got ${pyRepr(secondaryRoute)}`,
      );
    }
    if (secondaryRoute === goldRoute) {
      throw new ValueError(
        `${where}: secondary_route must differ from gold_route (${pyRepr(goldRoute)})`,
      );
    }
    const tags = (data.tags as readonly string[] | undefined) ?? [];
    if (!tags.includes("mixed")) {
      throw new ValueError(`${where}: items with secondary_route need the 'mixed' tag`);
    }
  }
  const item = new Item(
    String(data.id),
    kind,
    String(data.bot_question),
    String(data.learner_message),
    goldRoute,
    language,
    (data.expected_pattern as string | null | undefined) ?? null,
    (data.gold_value as string | null | undefined) ?? null,
    (data.gold_grade as string | null | undefined) ?? null,
    secondaryRoute,
    (data.tags as readonly string[] | undefined)?.map(String) ?? [],
    (data.accepted as string | null | undefined) ?? null,
  );
  const carriesAnswer = item.carries_answer;
  if (kind === "word") {
    if (item.expected_pattern) {
      throw new ValueError(`${where}: word items must not have expected_pattern`);
    }
    if (!item.accepted) {
      throw new ValueError(`${where}: word items need accepted (the accepted word)`);
    }
    if (item.gold_grade !== null) {
      throw new ValueError(`${where}: word items must have gold_grade null`);
    }
    if (carriesAnswer && item.gold_value === null) {
      throw new ValueError(
        `${where}: word items whose route or secondary route is 'answered' need a gold_value`,
      );
    }
    if (!carriesAnswer && item.gold_value !== null) {
      throw new ValueError(
        `${where}: word items with no answer inside must have gold_value null`,
      );
    }
  } else {
    // copy and own are graded against the lesson rule / target sentence
    if (!item.expected_pattern) {
      throw new ValueError(`${where}: ${kind} items need expected_pattern`);
    }
    if (kind === "copy" && !item.accepted) {
      throw new ValueError(`${where}: copy items need accepted (the target sentence)`);
    }
    if (kind === "own" && item.accepted !== null) {
      throw new ValueError(`${where}: own items must have accepted null`);
    }
    if (item.gold_value !== null) {
      throw new ValueError(`${where}: ${kind} items must have gold_value null`);
    }
    if (carriesAnswer) {
      // The turn contains an answer (even inside a help/account turn):
      // the answer is kept, so it must be graded.
      if (!LABELS[GRADE].includes(item.gold_grade as string)) {
        throw new ValueError(
          `${where}: ${kind} items whose route or secondary route is 'answered' need a ` +
            `gold_grade from ${pyReprTuple(LABELS[GRADE])}, got ${pyRepr(item.gold_grade)}`,
        );
      }
      if (kind === "own" && item.gold_grade === "wrong_sentence") {
        throw new ValueError(
          `${where}: own items cannot be wrong_sentence (copy-only label)`,
        );
      }
    } else if (item.gold_grade !== null) {
      // No answer inside: grade is null (grade never runs).
      throw new ValueError(
        `${where}: ${kind} items with no answer inside (gold_route ` +
          `${pyRepr(goldRoute)}, secondary ${pyRepr(item.secondary_route)}) must have ` +
          `gold_grade null`,
      );
    }
  }
  return item;
}
