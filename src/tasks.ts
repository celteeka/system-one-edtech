/** Task definitions shared by adapters, the runner and metrics. */

export const ROUTE = "route";
export const HAS_ANSWER = "has_answer";
export const EXTRACT = "extract";
export const GRADE = "grade";

export const ROUTE_LABELS: readonly string[] = [
  "answered",
  "confused",
  "needs_help",
  "account_request",
  "off_topic",
];
export const HAS_ANSWER_LABELS: readonly string[] = ["yes", "no"];
export const GRADE_LABELS: readonly string[] = [
  "correct",
  "small_error",
  "wrong_sentence",
  "wrong_structure",
  "in_spanish",
];

// Precedence for mixed-intent items: the highest-precedence intent becomes
// gold_route, the other one secondary_route (see data/ANSWER_KEY.md).
export const ROUTE_PRECEDENCE: readonly string[] = [
  "needs_help",
  "account_request",
  "answered",
  "confused",
  "off_topic",
];

export const LABELS: Record<string, readonly string[]> = {
  [ROUTE]: ROUTE_LABELS,
  [HAS_ANSWER]: HAS_ANSWER_LABELS,
  [GRADE]: GRADE_LABELS,
};

export const LANGUAGES: readonly string[] = ["en", "es", "mixed"];
