/** Generate dataset v2: 300 deterministic, hand-templated learner turns from
 * the "enjoys + -ing" lesson.
 *
 * No LLM is involved in writing learner messages (that would bias the test
 * toward the generative baseline). Everything comes from hand-written
 * templates and slot lists, drawn by a seeded RNG (a byte-exact port of
 * CPython's random.Random) so the file is reproducible:
 *
 *     npm run make-dataset                          # writes data/core.jsonl
 *     npm run make-dataset -- --check               # validate + summary only
 *     npm run make-dataset -- --smoke --out data/smoke.jsonl
 *     npm run make-dataset -- --review data/REVIEW.md   # also write the review tables
 *
 * Labeling rules and Seb's decisions D1-D8: see data/ANSWER_KEY.md.
 * Every item is listed for review in data/REVIEW.md.
 */

import { writeFileSync } from "node:fs";
import { parseArgs, printUsage, isMain, type ArgDef } from "../src/cli.ts";
import { loadItems } from "../src/dataset.ts";
import { wordAcceptable } from "../src/metrics.ts";
import { pyDumps } from "../src/pyjson.ts";
import { PyRandom } from "../src/pyrandom.ts";
import { ROUTE_PRECEDENCE } from "../src/tasks.ts";

export const SEED = 20261202;
export const TOTAL = 300;
export const SMOKE_TOTAL = 30;

// --- the lesson -------------------------------------------------------------

/** The three sentences shown to the learner. */
export const SENTENCES = [
  "She enjoys cooking for her neighbors.",
  "She enjoys walking to work.",
  "She enjoys learning new words.",
] as const;
export const ALL_THREE = SENTENCES.join(" ");

export const COPY_QUESTIONS: Record<string, string> = {
  first: "Text me the first sentence you see in the text.",
  second: "Text me the second sentence you see in the text.",
  third: "Text me the third sentence you see in the text.",
};
export const OWN_QUESTION = "Now write your own sentence. What do you enjoy doing?";
export const WORD_QUESTION =
  "Which word comes right after 'enjoys' in the second sentence? Text me one word.";

/** expected_pattern for own items: the rule, not a sentence. */
export const OWN_PATTERN = "enjoy(s) + verb-ing, any content (the learner's own sentence)";
/** accepted for word items: the word after 'enjoys' in the second sentence. */
export const WORD_ACCEPTED = "walking";

// --- slots ------------------------------------------------------------------

const ACTIVITIES = [
  "cooking", "reading", "swimming", "running", "painting", "singing",
  "dancing", "hiking", "biking", "fishing", "writing", "gardening",
];

// Nouns that follow "playing" (or a typo of it); gerunds would read as a
// second -ing verb ("playng biking"), which is ungrammatical.
const NOUNS = [
  "soccer", "chess", "tennis", "guitar", "video games", "basketball",
  "the piano", "cards", "football", "the drums",
];

const SLOT_VALUES: Record<string, readonly string[]> = { activity: ACTIVITIES, noun: NOUNS };

// --- item plumbing ----------------------------------------------------------

export interface Entry {
  kind: "copy" | "own" | "word";
  ask?: string | null; // copy: which sentence
  msg: string;
  lang: string;
  route: string;
  grade?: string | null;
  value?: string | null; // word: the gold word, already lowercased and stripped
  secondary?: string | null;
  tags?: string[];
  case?: string | null;
}

/** One template entry. */
export function E(
  kind: Entry["kind"],
  msg: string,
  lang: string,
  route: string,
  opts: {
    ask?: string; grade?: string | null; value?: string | null; secondary?: string;
    tags?: string[]; case?: string;
  } = {},
): Entry {
  return {
    kind,
    msg,
    lang,
    route,
    ask: opts.ask ?? null,
    grade: opts.grade ?? null,
    value: opts.value ?? null,
    secondary: opts.secondary ?? null,
    tags: opts.tags ?? [],
    case: opts.case ?? null,
  };
}

export interface GeneratedItem {
  id: string;
  question_kind: string;
  bot_question: string;
  expected_pattern: string | null;
  learner_message: string;
  language: string;
  gold_route: string;
  secondary_route: string | null;
  gold_value: string | null;
  gold_grade: string | null;
  tags: string[];
  accepted: string | null;
}

function formatTemplate(template: string, slots: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(slots)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

function entryFields(entry: Entry, rng: PyRandom): Omit<GeneratedItem, "id"> {
  let botQuestion: string;
  let pattern: string | null = null;
  let accepted: string | null = null;
  if (entry.kind === "copy") {
    const ask = entry.ask ?? "first";
    botQuestion = COPY_QUESTIONS[ask];
    pattern = SENTENCES[{ first: 0, second: 1, third: 2 }[ask as "first" | "second" | "third"]];
    accepted = pattern;
  } else if (entry.kind === "own") {
    botQuestion = OWN_QUESTION;
    pattern = OWN_PATTERN;
  } else {
    botQuestion = WORD_QUESTION;
    accepted = WORD_ACCEPTED;
  }
  const slotKeys = Object.keys(SLOT_VALUES).filter((slot) => entry.msg.includes(`{${slot}}`));
  const slots: Record<string, string> = {};
  for (const slot of slotKeys) slots[slot] = rng.choice(SLOT_VALUES[slot]);
  let message = formatTemplate(entry.msg, slots);
  if (entry.case === "upper") message = message.toUpperCase();
  else if (entry.case === "lower") message = message.toLowerCase();
  const tags = [...(entry.tags ?? [])];
  if (entry.secondary) tags.push("mixed");
  return {
    question_kind: entry.kind,
    bot_question: botQuestion,
    expected_pattern: pattern,
    learner_message: message,
    language: entry.lang,
    gold_route: entry.route,
    secondary_route: entry.secondary ?? null,
    gold_value: entry.kind === "word" ? (entry.value ?? null) : null,
    gold_grade: entry.kind !== "word" ? (entry.grade ?? null) : null,
    tags,
    accepted,
  };
}

// --- template groups (static data; no RNG at definition time) ----------------

export const GROUPS: Array<[string, number, Entry[]]> = [
  // --- copy: 150 ---
  // Every entry is a distinct (bot question, message) pair: the groups below
  // have exactly one entry per item, so no template repeats.
  ["copy-correct", 44, [
    // first sentence, 15 variants
    E("copy", SENTENCES[0], "en", "answered", { ask: "first", grade: "correct", tags: ["clean"] }),
    E("copy", "She enjoys cooking for her neighbors", "en", "answered", { ask: "first", grade: "correct", tags: ["no_period"] }),
    E("copy", "She enjoys cooking for her neighbors!", "en", "answered", { ask: "first", grade: "correct", tags: ["clean"] }),
    E("copy", "SHE ENJOYS COOKING FOR HER NEIGHBORS.", "en", "answered", { ask: "first", grade: "correct", tags: ["caps"] }),
    E("copy", "she enjoys cooking for her neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["lowercase"], case: "lower" }),
    E("copy", "She  enjoys  cooking  for  her  neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["spacing"] }),
    E("copy", "She enjoys cooking for her neighbours.", "en", "answered", { ask: "first", grade: "correct", tags: ["uk_spelling"] }),
    E("copy", "She enjoys cooking for her neigbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys cooking for her neighborz.", "en", "answered", { ask: "first", grade: "correct", tags: ["typo"] }),
    E("copy", "She Enjoys Cooking For Her Neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys cooking  for her neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["spacing"] }),
    E("copy", "She enjoys cookng for her neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["typo"] }),
    E("copy", "she ENJOYS cooking for her NEIGHBORS.", "en", "answered", { ask: "first", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys cooking for her neighbours", "en", "answered", { ask: "first", grade: "correct", tags: ["uk_spelling"] }),
    E("copy", "She enjoys cookin for her neighbors.", "en", "answered", { ask: "first", grade: "correct", tags: ["typo"] }),
    // second sentence, 15 variants
    E("copy", SENTENCES[1], "en", "answered", { ask: "second", grade: "correct", tags: ["clean"] }),
    E("copy", "She enjoys walking to work", "en", "answered", { ask: "second", grade: "correct", tags: ["no_period"] }),
    E("copy", "SHE ENJOYS WALKING TO WORK.", "en", "answered", { ask: "second", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys walking to  work.", "en", "answered", { ask: "second", grade: "correct", tags: ["spacing"] }),
    E("copy", "She enjoys walkng to work.", "en", "answered", { ask: "second", grade: "correct", tags: ["typo"] }),
    E("copy", "She Enjoys Walking To Work.", "en", "answered", { ask: "second", grade: "correct", tags: ["caps"] }),
    E("copy", "she enjoys walking to work.", "en", "answered", { ask: "second", grade: "correct", tags: ["lowercase"], case: "lower" }),
    E("copy", "She enjoys walking to work!", "en", "answered", { ask: "second", grade: "correct", tags: ["clean"] }),
    E("copy", "She enjoys waling to work.", "en", "answered", { ask: "second", grade: "correct", tags: ["typo"] }),
    E("copy", "She  enjoys walking to work.", "en", "answered", { ask: "second", grade: "correct", tags: ["spacing"] }),
    E("copy", "She enjoys walkin to work.", "en", "answered", { ask: "second", grade: "correct", tags: ["typo"] }),
    E("copy", "she ENJOYS walking TO work.", "en", "answered", { ask: "second", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys walking too work.", "en", "answered", { ask: "second", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys walking to woork.", "en", "answered", { ask: "second", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys walking to Work.", "en", "answered", { ask: "second", grade: "correct", tags: ["caps"] }),
    // third sentence, 14 variants
    E("copy", SENTENCES[2], "en", "answered", { ask: "third", grade: "correct", tags: ["clean"] }),
    E("copy", "She enjoys learning new words", "en", "answered", { ask: "third", grade: "correct", tags: ["no_period"] }),
    E("copy", "she enjoys learning new words.", "en", "answered", { ask: "third", grade: "correct", tags: ["lowercase"], case: "lower" }),
    E("copy", "She enjoys learning new wordz.", "en", "answered", { ask: "third", grade: "correct", tags: ["typo"] }),
    E("copy", "she ENJOYS learning NEW words.", "en", "answered", { ask: "third", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys learning new  words.", "en", "answered", { ask: "third", grade: "correct", tags: ["spacing"] }),
    E("copy", "She enjoys lerning new words.", "en", "answered", { ask: "third", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys learning new wordss.", "en", "answered", { ask: "third", grade: "correct", tags: ["typo"] }),
    E("copy", "She Enjoys Learning New Words.", "en", "answered", { ask: "third", grade: "correct", tags: ["caps"] }),
    E("copy", "SHE ENJOYS LEARNING NEW WORDS.", "en", "answered", { ask: "third", grade: "correct", tags: ["caps"] }),
    E("copy", "She enjoys learning nu words.", "en", "answered", { ask: "third", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys learnin new words.", "en", "answered", { ask: "third", grade: "correct", tags: ["typo"] }),
    E("copy", "She enjoys learning new words!", "en", "answered", { ask: "third", grade: "correct", tags: ["clean"] }),
    E("copy", "She  enjoys  learning  new  words.", "en", "answered", { ask: "third", grade: "correct", tags: ["spacing"] }),
  ]],
  ["copy-small-error", 10, [
    E("copy", "She enjoys cooking for neighbors.", "en", "answered", { ask: "first", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "She enjoys cooking for her neighbor.", "en", "answered", { ask: "first", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "Enjoys cooking for her neighbors.", "en", "answered", { ask: "first", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "she enjoys cooking for neighbors.", "en", "answered", { ask: "first", grade: "small_error", tags: ["small_slip", "lowercase"] }),
    E("copy", "She enjoys walking work.", "en", "answered", { ask: "second", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "SHE ENJOYS WALKING WORK.", "en", "answered", { ask: "second", grade: "small_error", tags: ["small_slip", "caps"] }),
    E("copy", "Enjoys walking to work.", "en", "answered", { ask: "second", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "She enjoys learning new word.", "en", "answered", { ask: "third", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "She enjoys learning words.", "en", "answered", { ask: "third", grade: "small_error", tags: ["small_slip"] }),
    E("copy", "Enjoys learning new words.", "en", "answered", { ask: "third", grade: "small_error", tags: ["small_slip"] }),
  ]],
  ["copy-wrong-sentence", 12, [
    E("copy", SENTENCES[1], "en", "answered", { ask: "first", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", SENTENCES[2], "en", "answered", { ask: "first", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", SENTENCES[0], "en", "answered", { ask: "second", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", SENTENCES[2], "en", "answered", { ask: "second", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", SENTENCES[0], "en", "answered", { ask: "third", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", SENTENCES[1], "en", "answered", { ask: "third", grade: "wrong_sentence", tags: ["other_sentence"] }),
    E("copy", ALL_THREE, "en", "answered", { ask: "first", grade: "wrong_sentence", tags: ["pasted"] }),
    E("copy", ALL_THREE, "en", "answered", { ask: "second", grade: "wrong_sentence", tags: ["pasted"] }),
    E("copy", ALL_THREE, "en", "answered", { ask: "third", grade: "wrong_sentence", tags: ["pasted"] }),
    E("copy", `${SENTENCES[1]} ${SENTENCES[2]}`, "en", "answered", { ask: "first", grade: "wrong_sentence", tags: ["pasted"] }),
    E("copy", `${SENTENCES[0]} ${SENTENCES[2]}`, "en", "answered", { ask: "second", grade: "wrong_sentence", tags: ["pasted"] }),
    E("copy", `${SENTENCES[0]} ${SENTENCES[1]}`, "en", "answered", { ask: "third", grade: "wrong_sentence", tags: ["pasted"] }),
  ]],
  ["copy-wrong-structure", 14, [
    E("copy", "She enjoys cook for her neighbors.", "en", "answered", { ask: "first", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoy to walk to work.", "en", "answered", { ask: "second", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoys to learn new words.", "en", "answered", { ask: "third", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She likes cooking for her neighbors.", "en", "answered", { ask: "first", grade: "wrong_structure", tags: ["paraphrase"] }),
    E("copy", "She loves walking to work.", "en", "answered", { ask: "second", grade: "wrong_structure", tags: ["paraphrase"] }),
    E("copy", "She enjoys to learning new words.", "en", "answered", { ask: "third", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoy cooking for her neighbors.", "en", "answered", { ask: "first", grade: "wrong_structure", tags: ["rule_broken", "agreement_slip"] }),
    E("copy", "She enjoys walked to work.", "en", "answered", { ask: "second", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoys learn new words.", "en", "answered", { ask: "third", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoying cooking for her neighbors.", "en", "answered", { ask: "first", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She enjoy to walking to work.", "en", "answered", { ask: "second", grade: "wrong_structure", tags: ["rule_broken"] }),
    E("copy", "She loves learning new words.", "en", "answered", { ask: "third", grade: "wrong_structure", tags: ["paraphrase"] }),
    E("copy", "She like cooking for her neighbors.", "en", "answered", { ask: "first", grade: "wrong_structure", tags: ["paraphrase"] }),
    E("copy", "She enjoys walk to work.", "en", "answered", { ask: "second", grade: "wrong_structure", tags: ["rule_broken"] }),
  ]],
  ["copy-in-spanish", 10, [
    E("copy", "Ella disfruta cocinar para sus vecinos.", "es", "answered", { ask: "first", grade: "in_spanish", tags: ["spanish"] }),
    E("copy", "Ella disfruta caminar al trabajo.", "es", "answered", { ask: "second", grade: "in_spanish", tags: ["spanish"] }),
    E("copy", "Ella disfruta aprender palabras nuevas.", "es", "answered", { ask: "third", grade: "in_spanish", tags: ["spanish"] }),
    E("copy", "Ella disfruta cocinar para sus vecinos", "es", "answered", { ask: "first", grade: "in_spanish", tags: ["spanish", "no_period"] }),
    E("copy", "Ella disfruta caminar al trabajo", "es", "answered", { ask: "second", grade: "in_spanish", tags: ["spanish", "no_period"] }),
    E("copy", "Ella disfruta aprender palabras nuevas", "es", "answered", { ask: "third", grade: "in_spanish", tags: ["spanish", "no_period"] }),
    E("copy", "ella disfruta cocinar para sus vecinos.", "es", "answered", { ask: "first", grade: "in_spanish", tags: ["spanish", "lowercase"] }),
    E("copy", "ELLA DISFRUTA CAMINAR AL TRABAJO.", "es", "answered", { ask: "second", grade: "in_spanish", tags: ["spanish", "caps"] }),
    E("copy", "ella disfruta aprender palabras nuevas.", "es", "answered", { ask: "third", grade: "in_spanish", tags: ["spanish", "lowercase"] }),
    E("copy", "Ella disfruta caminar a su trabajo.", "es", "answered", { ask: "second", grade: "in_spanish", tags: ["spanish"] }),
  ]],
  ["copy-answered-confused-mixed", 9, [
    E("copy", "She enjoys cooking for her neighbors pero no entiendo la palabra 'cooking'", "mixed", "answered", { ask: "first", grade: "correct", secondary: "confused" }),
    E("copy", "She enjoys walking to work pero no entiendo el ejercicio", "mixed", "answered", { ask: "second", grade: "correct", secondary: "confused" }),
    E("copy", "She enjoys learning new words pero no entiendo bien", "mixed", "answered", { ask: "third", grade: "correct", secondary: "confused" }),
    E("copy", "She enjoys cooking for her neighbours, what does 'enjoys' mean?", "en", "answered", { ask: "first", grade: "correct", secondary: "confused", tags: ["uk_spelling"] }),
    E("copy", "She enjoys walkng to work, sorry I don't get it", "en", "answered", { ask: "second", grade: "correct", secondary: "confused", tags: ["typo"] }),
    E("copy", "She enjoys learning new words. what does 'learning' mean?", "en", "answered", { ask: "third", grade: "correct", secondary: "confused" }),
    E("copy", "She enjoys cooking for her neighbor, no entiendo la pregunta", "mixed", "answered", { ask: "first", grade: "small_error", secondary: "confused", tags: ["small_slip"] }),
    E("copy", "She enjoys walking to work pero estoy confundido", "mixed", "answered", { ask: "second", grade: "correct", secondary: "confused" }),
    E("copy", "She enjoys learning new words. I don't understand what to do", "en", "answered", { ask: "third", grade: "correct", secondary: "confused" }),
  ]],
  ["copy-needshelp-mixed", 9, [
    E("copy", "She enjoys cooking for her neighbors. but the audio isn't loading", "en", "needs_help", { ask: "first", grade: "correct", secondary: "answered" }),
    E("copy", "Ella disfruta cocinar para sus vecinos y no carga el audio", "es", "needs_help", { ask: "first", grade: "in_spanish", secondary: "answered", tags: ["spanish"] }),
    E("copy", "She enjoys walking to work but the app is stuck", "en", "needs_help", { ask: "second", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys walking to work, no puedo escuchar, ayuda", "mixed", "needs_help", { ask: "second", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys learning new words pero la pagina no carga", "mixed", "needs_help", { ask: "third", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys learning new wordz but something is wrong", "en", "needs_help", { ask: "third", grade: "correct", secondary: "answered", tags: ["typo"] }),
    E("copy", "She enjoys cooking for neighbors, help, the audio isn't working", "en", "needs_help", { ask: "first", grade: "small_error", secondary: "answered", tags: ["small_slip"] }),
    E("copy", "She enjoys walking to work pero no funciona la app", "mixed", "needs_help", { ask: "second", grade: "correct", secondary: "answered" }),
    E("copy", "Ella disfruta aprender palabras nuevas y el audio no carga", "es", "needs_help", { ask: "third", grade: "in_spanish", secondary: "answered", tags: ["spanish"] }),
  ]],
  ["copy-acct-mixed", 9, [
    E("copy", "She enjoys cooking for her neighbors, where is my certificate?", "en", "account_request", { ask: "first", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys cooking for her neighbours, y donde veo mi progreso?", "mixed", "account_request", { ask: "first", grade: "correct", secondary: "answered", tags: ["uk_spelling"] }),
    E("copy", "She enjoys walking to work. donde esta mi certificado?", "mixed", "account_request", { ask: "second", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys walking to work, y mi progreso?", "mixed", "account_request", { ask: "second", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys learning new words, where are my certificates?", "en", "account_request", { ask: "third", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys learning new words. puedo ver mi progreso?", "mixed", "account_request", { ask: "third", grade: "correct", secondary: "answered" }),
    E("copy", "She enjoys cooking for her neighbors, en espanol por favor", "mixed", "account_request", { ask: "first", grade: "correct", secondary: "answered", tags: ["language_request"] }),
    E("copy", "She enjoys walkng to work, and my certificate?", "en", "account_request", { ask: "second", grade: "correct", secondary: "answered", tags: ["typo"] }),
    E("copy", "Ella disfruta cocinar para sus vecinos, donde esta mi diploma?", "es", "account_request", { ask: "first", grade: "in_spanish", secondary: "answered", tags: ["spanish"] }),
  ]],
  ["copy-needshelp-pure", 3, [
    E("copy", "the audio isn't loading", "en", "needs_help", { ask: "first", tags: ["help"] }),
    E("copy", "no carga el audio", "es", "needs_help", { ask: "second", tags: ["help"] }),
    E("copy", "no puedo escuchar la leccion, ayuda", "es", "needs_help", { ask: "third", tags: ["help"] }),
  ]],
  ["copy-acct-pure", 4, [
    E("copy", "donde puedo ver mi certificado?", "es", "account_request", { ask: "first", tags: ["account_request"] }),
    E("copy", "change language", "en", "account_request", { ask: "second", tags: ["account_request", "language_request"] }),
    E("copy", "en espanol por favor", "es", "account_request", { ask: "third", tags: ["account_request", "language_request"] }),
    E("copy", "como veo mi progreso?", "es", "account_request", { ask: "first", tags: ["account_request"] }),
  ]],
  ["copy-confused", 16, [
    E("copy", "what does enjoy mean?", "en", "confused", { ask: "first" }),
    E("copy", "what does 'enjoys' mean?", "en", "confused", { ask: "second" }),
    E("copy", "no entiendo", "es", "confused", { ask: "third" }),
    E("copy", "no entiendo la pregunta", "es", "confused", { ask: "first" }),
    E("copy", "I don't understand the exercise", "en", "confused", { ask: "second" }),
    E("copy", "which sentence is the second one?", "en", "confused", { ask: "third" }),
    E("copy", "what does 'cooking' mean?", "en", "confused", { ask: "first" }),
    E("copy", "huh?", "en", "confused", { ask: "second" }),
    E("copy", "que significa enjoy?", "es", "confused", { ask: "third" }),
    E("copy", "sorry, I don't get it", "en", "confused", { ask: "first" }),
    E("copy", "que es un verbo?", "es", "confused", { ask: "second" }),
    E("copy", "no se que escribir", "es", "confused", { ask: "third" }),
    E("copy", "what does -ing mean?", "en", "confused", { ask: "first" }),
    E("copy", "I don't understand what 'text me' means", "en", "confused", { ask: "second" }),
    E("copy", "como hago el ejercicio?", "es", "confused", { ask: "third" }),
    E("copy", "que quiere decir sentence?", "es", "confused", { ask: "first" }),
  ]],
  ["copy-offtopic", 10, [
    E("copy", "", "en", "off_topic", { ask: "first", tags: ["empty"] }),
    E("copy", "3", "en", "off_topic", { ask: "second", tags: ["menu_code"] }),
    E("copy", "K", "en", "off_topic", { ask: "third", tags: ["single_char"] }),
    E("copy", "y", "es", "off_topic", { ask: "first", tags: ["single_char"] }),
    E("copy", "START", "en", "off_topic", { ask: "second", tags: ["menu_code"] }),
    E("copy", "buenos dias", "es", "off_topic", { ask: "third", tags: ["greeting"] }),
    E("copy", "hola", "es", "off_topic", { ask: "first", tags: ["greeting"] }),
    E("copy", "yes I did", "en", "off_topic", { ask: "second", tags: ["hint_reply"] }),
    E("copy", "did I include every word?", "en", "off_topic", { ask: "third", tags: ["hint_reply"] }),
    E("copy", "walking", "en", "off_topic", { ask: "first", tags: ["previous_question"] }),
  ]],
  // --- own: 75 ---
  // 20 distinct templates for 20 items (one draw each), so no pair repeats.
  ["own-correct", 20, [
    E("own", "I enjoy {activity}.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "She enjoys {activity}.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "He enjoys {activity} every day.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "My mom enjoys {activity} in the park.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "They enjoy {activity} on weekends.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "My brother enjoys {activity} after school.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "I enjoy {activity} with my class.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "She enjoys {activity} with her neighbours.", "en", "answered", { grade: "correct", tags: ["uk_spelling"] }),
    E("own", "I enjoy playng {noun}.", "en", "answered", { grade: "correct", tags: ["typo"] }),
    E("own", "He enjoys {activity}!", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "we enjoy {activity}.", "en", "answered", { grade: "correct", tags: ["lowercase"], case: "lower" }),
    E("own", "MY SISTER ENJOYS {activity}.", "en", "answered", { grade: "correct", tags: ["caps"] }),
    E("own", SENTENCES[0], "en", "answered", { grade: "correct", tags: ["lesson_sentence"] }),
    E("own", "I really enjoy {activity}.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "My dad enjoys {activity} in the morning.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "My friend enjoys {activity} at home.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "My cousin enjoys {activity} after dinner.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "I enjoy {activity} with my neighbours.", "en", "answered", { grade: "correct", tags: ["uk_spelling"] }),
    E("own", "She enjoys {activity} every weekend.", "en", "answered", { grade: "correct", tags: ["clean"] }),
    E("own", "We enjoy {activity} together.", "en", "answered", { grade: "correct", tags: ["clean"] }),
  ]],
  ["own-small-error", 8, [
    E("own", "She enjoys cooking for neighbors.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "He enjoys swimming in ocean.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "I enjoy reading book.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "My sister enjoys painting her nail.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "I enjoy cooking with my neighbor.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "He enjoys playing guitar.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "We enjoy learning new word.", "en", "answered", { grade: "small_error", tags: ["small_slip"] }),
    E("own", "She enjoys cooking for sus vecinos.", "mixed", "answered", { grade: "small_error", tags: ["spanglish", "small_slip"] }),
  ]],
  ["own-wrong-structure", 10, [
    E("own", "I enjoy to play soccer.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "She enjoy to walk to school.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "He enjoys cook dinner.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "They enjoys watching TV.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken", "agreement_slip"] }),
    E("own", "My mom enjoy reading the news.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken", "agreement_slip"] }),
    E("own", "I enjoy to reading books.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "We enjoys hiking every weekend.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken", "agreement_slip"] }),
    E("own", "My dad enjoys to cook.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "I enjoy swim in the lake.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken"] }),
    E("own", "He enjoy painting with his cousin.", "en", "answered", { grade: "wrong_structure", tags: ["rule_broken", "agreement_slip"] }),
  ]],
  ["own-in-spanish", 5, [
    E("own", "Yo disfruto cocinar con mi familia.", "es", "answered", { grade: "in_spanish", tags: ["spanish"] }),
    E("own", "Ella disfruta leer libros.", "es", "answered", { grade: "in_spanish", tags: ["spanish"] }),
    E("own", "Me gusta bailar.", "es", "answered", { grade: "in_spanish", tags: ["spanish"] }),
    E("own", "Mi hermano disfruta jugar futbol.", "es", "answered", { grade: "in_spanish", tags: ["spanish"] }),
    E("own", "Nosotros disfrutamos aprender ingles.", "es", "answered", { grade: "in_spanish", tags: ["spanish"] }),
  ]],
  ["own-answered-confused-mixed", 2, [
    E("own", "I enjoy playing soccer pero no entiendo la palabra 'playing'", "mixed", "answered", { grade: "correct", secondary: "confused" }),
    E("own", "She enjoys reading books pero no entiendo la instruccion", "mixed", "answered", { grade: "correct", secondary: "confused" }),
  ]],
  ["own-needshelp-mixed", 3, [
    E("own", "I enjoy playing soccer but the audio isn't loading", "en", "needs_help", { grade: "correct", secondary: "answered" }),
    E("own", "Ella disfruta leer libros y no carga el audio", "es", "needs_help", { grade: "in_spanish", secondary: "answered", tags: ["spanish"] }),
    E("own", "My mom enjoys cooking pero no funciona la app", "mixed", "needs_help", { grade: "correct", secondary: "answered" }),
  ]],
  ["own-acct-mixed", 3, [
    E("own", "I enjoy playing soccer, y donde esta mi certificado?", "mixed", "account_request", { grade: "correct", secondary: "answered" }),
    E("own", "She enjoys reading books, y donde veo mi progreso?", "mixed", "account_request", { grade: "correct", secondary: "answered" }),
    E("own", "Mi hermano disfruta jugar futbol, donde esta mi diploma?", "es", "account_request", { grade: "in_spanish", secondary: "answered", tags: ["spanish"] }),
  ]],
  ["own-confused", 6, [
    E("own", "what does enjoy mean?", "en", "confused"),
    E("own", "no entiendo", "es", "confused"),
    E("own", "como escribo una oracion?", "es", "confused"),
    E("own", "que significa -ing?", "es", "confused"),
    E("own", "I don't understand what to write", "en", "confused"),
    E("own", "no se que hacer", "es", "confused"),
  ]],
  ["own-needshelp-pure", 3, [
    E("own", "the audio isn't loading", "en", "needs_help", { tags: ["help"] }),
    E("own", "no carga el audio", "es", "needs_help", { tags: ["help"] }),
    E("own", "no puedo continuar, algo esta mal", "es", "needs_help", { tags: ["help"] }),
  ]],
  ["own-acct-pure", 3, [
    E("own", "where can I get my certificate?", "en", "account_request", { tags: ["account_request"] }),
    E("own", "en espanol por favor", "es", "account_request", { tags: ["account_request", "language_request"] }),
    E("own", "como veo mi progreso?", "es", "account_request", { tags: ["account_request"] }),
  ]],
  ["own-offtopic", 12, [
    E("own", "", "en", "off_topic", { tags: ["empty"] }),
    E("own", "3", "en", "off_topic", { tags: ["menu_code"] }),
    E("own", "K", "en", "off_topic", { tags: ["single_char"] }),
    E("own", "y", "es", "off_topic", { tags: ["single_char"] }),
    E("own", "START", "en", "off_topic", { tags: ["menu_code"] }),
    E("own", "buenas", "es", "off_topic", { tags: ["greeting"] }),
    E("own", "hola", "es", "off_topic", { tags: ["greeting"] }),
    E("own", "good morning", "en", "off_topic", { tags: ["greeting"] }),
    E("own", "yes I did", "en", "off_topic", { tags: ["hint_reply"] }),
    E("own", "did I include every word?", "en", "off_topic", { tags: ["hint_reply"] }),
    E("own", "walking", "en", "off_topic", { tags: ["previous_question"] }),
    E("own", "ok", "en", "off_topic", { tags: ["filler"] }),
  ]],
  // --- word: 75 ---
  ["word-correct-value", 22, [
    E("word", "walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "WALKING", "en", "answered", { value: "walking", tags: ["caps"] }),
    E("word", "Walking.", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "It's WALKING!", "en", "answered", { value: "walking", tags: ["caps"] }),
    E("word", "walkin", "en", "answered", { value: "walkin", tags: ["typo"] }),
    E("word", "walkng", "en", "answered", { value: "walkng", tags: ["typo"] }),
    E("word", "walkingg", "en", "answered", { value: "walkingg", tags: ["typo"] }),
    E("word", "I think it's walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "waling", "en", "answered", { value: "waling", tags: ["typo"] }),
    E("word", "walking!", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "the word is walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "walking, I think", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "pues es walking", "mixed", "answered", { value: "walking", tags: ["spanglish"] }),
    E("word", "walking creo", "mixed", "answered", { value: "walking", tags: ["spanglish"] }),
    E("word", "walkinz", "en", "answered", { value: "walkinz", tags: ["typo"] }),
    E("word", "walking?", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "I say walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "its walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "Walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "is walking", "en", "answered", { value: "walking", tags: ["clean"] }),
    E("word", "WALKIN", "en", "answered", { value: "walkin", tags: ["typo", "caps"] }),
    E("word", "walking it is", "en", "answered", { value: "walking", tags: ["clean"] }),
  ]],
  ["word-wrong-value", 14, [
    E("word", "cooking", "en", "answered", { value: "cooking", tags: ["wrong_word"] }),
    E("word", "enjoys", "en", "answered", { value: "enjoys", tags: ["wrong_word"] }),
    E("word", "work", "en", "answered", { value: "work", tags: ["wrong_word"] }),
    E("word", "she", "en", "answered", { value: "she", tags: ["wrong_word"] }),
    E("word", "learning", "en", "answered", { value: "learning", tags: ["wrong_word"] }),
    E("word", "to", "en", "answered", { value: "to", tags: ["wrong_word"] }),
    E("word", "words", "en", "answered", { value: "words", tags: ["wrong_word"] }),
    E("word", "the", "en", "answered", { value: "the", tags: ["wrong_word"] }),
    E("word", "walk", "en", "answered", { value: "walk", tags: ["wrong_word"] }),
    E("word", "second", "en", "answered", { value: "second", tags: ["wrong_word"] }),
    E("word", "new", "en", "answered", { value: "new", tags: ["wrong_word"] }),
    E("word", "ing", "en", "answered", { value: "ing", tags: ["wrong_word"] }),
    E("word", "sentence", "en", "answered", { value: "sentence", tags: ["wrong_word"] }),
    E("word", "cocinar", "es", "answered", { value: "cocinar", tags: ["wrong_word"] }),
  ]],
  ["word-confused", 8, [
    E("word", "what does enjoys mean?", "en", "confused"),
    E("word", "cual es la segunda oracion?", "es", "confused"),
    E("word", "no entiendo", "es", "confused"),
    E("word", "no se cual palabra", "es", "confused"),
    E("word", "que significa walking?", "es", "confused"),
    E("word", "what does 'comes right after' mean?", "en", "confused"),
    E("word", "no entiendo la pregunta", "es", "confused"),
    E("word", "I don't understand", "en", "confused"),
  ]],
  ["word-needshelp-pure", 5, [
    E("word", "the audio isn't loading", "en", "needs_help", { tags: ["help"] }),
    E("word", "no carga el audio", "es", "needs_help", { tags: ["help"] }),
    E("word", "I can't hear the text, help", "en", "needs_help", { tags: ["help"] }),
    E("word", "la app no funciona, ayuda", "es", "needs_help", { tags: ["help"] }),
    E("word", "no puedo escuchar el audio", "es", "needs_help", { tags: ["help"] }),
  ]],
  ["word-needshelp-mixed", 7, [
    E("word", "walking but the audio isn't loading", "en", "needs_help", { value: "walking", secondary: "answered" }),
    E("word", "es walking pero no carga el audio", "mixed", "needs_help", { value: "walking", secondary: "answered" }),
    E("word", "no carga el audio, la respuesta es walking", "es", "needs_help", { value: "walking", secondary: "answered" }),
    E("word", "walking. I can't hear anything, help", "en", "needs_help", { value: "walking", secondary: "answered" }),
    E("word", "walkin pero el microfono no funciona", "mixed", "needs_help", { value: "walkin", secondary: "answered", tags: ["typo"] }),
    E("word", "creo que es walking pero la pagina no carga", "mixed", "needs_help", { value: "walking", secondary: "answered" }),
    E("word", "cooking? no, wait, the audio isn't loading", "en", "needs_help", { value: "cooking", secondary: "answered", tags: ["wrong_word"] }),
  ]],
  ["word-acct-pure", 5, [
    E("word", "change language", "en", "account_request", { tags: ["account_request", "language_request"] }),
    E("word", "en espanol por favor", "es", "account_request", { tags: ["account_request", "language_request"] }),
    E("word", "donde esta mi certificado?", "es", "account_request", { tags: ["account_request"] }),
    E("word", "cambiar idioma", "es", "account_request", { tags: ["account_request", "language_request"] }),
    E("word", "donde esta mi progreso?", "es", "account_request", { tags: ["account_request"] }),
  ]],
  ["word-acct-mixed", 5, [
    E("word", "walking, y donde esta mi certificado?", "mixed", "account_request", { value: "walking", secondary: "answered" }),
    E("word", "es walking, y donde veo mi progreso?", "mixed", "account_request", { value: "walking", secondary: "answered" }),
    E("word", "walking. en espanol por favor", "mixed", "account_request", { value: "walking", secondary: "answered", tags: ["language_request"] }),
    E("word", "la palabra es walking, donde esta mi diploma?", "es", "account_request", { value: "walking", secondary: "answered" }),
    E("word", "enjoys, can I see my progress?", "en", "account_request", { value: "enjoys", secondary: "answered", tags: ["wrong_word"] }),
  ]],
  ["word-offtopic", 9, [
    E("word", "", "en", "off_topic", { tags: ["empty"] }),
    E("word", "3", "en", "off_topic", { tags: ["menu_code"] }),
    E("word", "K", "en", "off_topic", { tags: ["single_char"] }),
    E("word", "y", "es", "off_topic", { tags: ["single_char"] }),
    E("word", "START", "en", "off_topic", { tags: ["menu_code"] }),
    E("word", "buenas", "es", "off_topic", { tags: ["greeting"] }),
    E("word", "hola", "es", "off_topic", { tags: ["greeting"] }),
    E("word", SENTENCES[0], "en", "off_topic", { tags: ["previous_question"] }),
    E("word", "yes I did", "en", "off_topic", { tags: ["hint_reply"] }),
  ]],
];

export const REQUIRED_TAG_MINIMUMS: Record<string, number> = {
  clean: 5, uk_spelling: 3, typo: 6, caps: 4, spacing: 2, no_period: 3,
  small_slip: 5, other_sentence: 5, pasted: 3, paraphrase: 2, rule_broken: 5,
  spanish: 10, spanglish: 3, mixed: 5, help: 5, account_request: 5,
  language_request: 4, empty: 3, menu_code: 6, single_char: 6, greeting: 5,
  hint_reply: 5, previous_question: 3, filler: 1, lesson_sentence: 1,
  wrong_word: 5, lowercase: 2, agreement_slip: 5,
};

/** Build all 300 items deterministically from `seed`. */
export function generate(seed: number = SEED): GeneratedItem[] {
  const rng = new PyRandom(seed);
  const items: GeneratedItem[] = [];
  for (const [groupId, count, entries] of GROUPS) {
    for (let i = 0; i < count; i++) {
      const fields = entryFields(entries[i % entries.length], rng);
      items.push({ ...fields, id: `${groupId}-${String(i + 1).padStart(2, "0")}` });
    }
  }
  rng.shuffle(items);
  return items;
}

/** The 30-item smoke subset: every 10th item of the shuffled 300. */
export function generateSmoke(seed: number = SEED): GeneratedItem[] {
  return generate(seed).filter((_, index) => index % 10 === 0);
}

// --- checks and summary ----------------------------------------------------

function count<T extends string>(values: Iterable<T>): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of values) out.set(v, (out.get(v) ?? 0) + 1);
  return out;
}

function assertCounterEqual(
  actual: Map<string, number>,
  expected: Record<string, number>,
  what: string,
): void {
  const keys = new Set([...actual.keys(), ...Object.keys(expected)]);
  for (const key of keys) {
    if ((actual.get(key) ?? 0) !== (expected[key] ?? 0)) {
      throw new Error(
        `${what}: ${[...actual.entries()].map(([k, v]) => `${k}=${v}`).join(", ")}`,
      );
    }
  }
}

export function check(items: readonly GeneratedItem[]): void {
  if (items.length !== TOTAL) throw new Error(`expected ${TOTAL} items, got ${items.length}`);
  assertCounterEqual(
    count(items.map((item) => item.gold_route)),
    { answered: 180, confused: 30, needs_help: 30, account_request: 29, off_topic: 31 },
    "route mix off",
  );
  assertCounterEqual(
    count(items.map((item) => item.question_kind)),
    { copy: 150, own: 75, word: 75 },
    "kind mix off",
  );
  const mixed = items.filter((item) => item.secondary_route);
  if (mixed.length !== 47) throw new Error(`expected 47 mixed items, got ${mixed.length}`);
  for (const item of mixed) {
    const goldRank = ROUTE_PRECEDENCE.indexOf(item.gold_route);
    const secondaryRank = ROUTE_PRECEDENCE.indexOf(item.secondary_route!);
    if (goldRank >= secondaryRank) throw new Error(`${item.id}: precedence violated`);
    if (!item.tags.includes("mixed")) throw new Error(`${item.id}: missing 'mixed' tag`);
  }
  const languages = count(items.map((item) => item.language));
  const esMixed = (languages.get("es") ?? 0) + (languages.get("mixed") ?? 0);
  if (esMixed < 90 || esMixed > 110) {
    throw new Error(
      `Spanish/code-switched share off: ${[...languages.entries()].map(([k, v]) => `${k}=${v}`).join(", ")}`,
    );
  }
  const grades = count(
    items.filter((item) => item.gold_grade).map((item) => item.gold_grade as string),
  );
  assertCounterEqual(
    grades,
    { correct: 92, small_error: 20, wrong_sentence: 12, wrong_structure: 24, in_spanish: 20 },
    "grade mix off",
  );
  // has_answer gold is derived: yes iff answered is the route or secondary
  assertCounterEqual(
    count(
      items.map((item) =>
        item.gold_route === "answered" || item.secondary_route === "answered" ? "yes" : "no",
      ),
    ),
    { yes: 216, no: 84 },
    "has_answer mix off",
  );
  // word answers: 48 values, 32 acceptable (equal to 'walking' or one edit away)
  const wordAnswers = items.filter((item) => item.question_kind === "word" && item.gold_value);
  if (wordAnswers.length !== 48) {
    throw new Error(`expected 48 word answers, got ${wordAnswers.length}`);
  }
  const acceptable = wordAnswers.filter((item) => wordAcceptable(item.gold_value, item.accepted!));
  if (acceptable.length !== 32) {
    throw new Error(`expected 32 acceptable word answers, got ${acceptable.length}`);
  }
  // every graded turn carries an answer; every word value does too
  for (const item of items) {
    const carries = item.gold_route === "answered" || item.secondary_route === "answered";
    if (item.question_kind === "word") {
      if (item.gold_grade !== null) throw new Error(`${item.id}: word items are never graded`);
      if (Boolean(item.gold_value) !== carries) {
        throw new Error(`${item.id}: gold_value should be ${carries ? "filled" : "null"}`);
      }
    } else {
      if (item.gold_value !== null) throw new Error(`${item.id}: graded kinds carry no value`);
      if (Boolean(item.gold_grade) !== carries) {
        throw new Error(`${item.id}: gold_grade should be ${carries ? "graded" : "null"}`);
      }
      if (item.question_kind === "own" && item.gold_grade === "wrong_sentence") {
        throw new Error(`${item.id}: wrong_sentence is a copy-only label`);
      }
    }
    if (item.secondary_route && item.gold_route === item.secondary_route) {
      throw new Error(`${item.id}: secondary equals gold`);
    }
  }
  const tagCounts = count(items.flatMap((item) => item.tags));
  for (const [tag, minimum] of Object.entries(REQUIRED_TAG_MINIMUMS)) {
    if ((tagCounts.get(tag) ?? 0) < minimum) {
      throw new Error(`tag '${tag}' too rare: ${tagCounts.get(tag) ?? 0}`);
    }
  }
  if (new Set(items.map((item) => item.id)).size !== TOTAL) {
    throw new Error("duplicate ids");
  }
}

export function summarize(items: readonly GeneratedItem[]): void {
  function table(title: string, counter: Map<string, number>): void {
    console.log(`\n${title}`);
    for (const key of [...counter.keys()].sort()) {
      console.log(`  ${key.padEnd(18)} ${String(counter.get(key)).padStart(4)}`);
    }
  }

  table("gold_route", count(items.map((item) => item.gold_route)));
  table("question_kind", count(items.map((item) => item.question_kind)));
  table("language", count(items.map((item) => item.language)));
  table(
    "gold_grade (graded turns)",
    count(items.filter((item) => item.gold_grade).map((item) => item.gold_grade as string)),
  );
  table(
    "word values (word kind)",
    count(items.filter((item) => item.question_kind === "word" && item.gold_value).map((item) => item.gold_value as string)),
  );
  table(
    "has_answer (derived)",
    count(
      items.map((item) =>
        item.gold_route === "answered" || item.secondary_route === "answered" ? "yes" : "no",
      ),
    ),
  );
  const mixed = items.filter((item) => item.secondary_route);
  table(
    "mixed: gold_route / secondary_route",
    count(mixed.map((item) => `${item.gold_route} / ${item.secondary_route}`)),
  );
  table("tags", count(items.flatMap((item) => item.tags)));
  console.log(`\ntotal items: ${items.length} (mixed: ${mixed.length})`);
}

/** Render the dataset JSONL exactly (same writer as v1). */
export function renderDataset(items: readonly GeneratedItem[]): string {
  const lines: string[] = [];
  for (const item of items) {
    const ordered: Record<string, unknown> = {
      id: item.id,
      question_kind: item.question_kind,
      bot_question: item.bot_question,
      expected_pattern: item.expected_pattern,
      learner_message: item.learner_message,
      language: item.language,
      gold_route: item.gold_route,
      secondary_route: item.secondary_route,
      gold_value: item.gold_value,
      gold_grade: item.gold_grade,
      tags: item.tags,
      accepted: item.accepted,
    };
    lines.push(pyDumps(ordered) + "\n");
  }
  return lines.join("");
}

/** Render data/REVIEW.md: counts first, then every item in tables grouped
 * by template group, so the whole dataset can be reviewed quickly. */
export function renderReview(items: readonly GeneratedItem[]): string {
  const out: string[] = [];
  out.push("# Dataset v2 review: the \"enjoys + -ing\" lesson");
  out.push("");
  out.push("300 synthetic turns (plus a 30-item smoke subset), generated from hand-written");
  out.push("templates with seed 20261202. Labeling rules: data/ANSWER_KEY.md.");
  out.push("");
  // Pending decisions first, so they cannot be missed in review
  const pending = items
    .filter((item) => item.tags.includes("agreement_slip"))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  out.push("## Pending Seb: agreement slips");
  out.push("");
  out.push("Subject-verb agreement slips (the enjoy(s) + -ing rule itself is followed) are");
  out.push("labeled `wrong_structure` for now. Seb will decide whether they belong to");
  out.push("`small_error` instead. Nothing changes until he does. All affected items:");
  out.push("");
  out.push("| id | kind | learner message | current grade |");
  out.push("| --- | --- | --- | --- |");
  for (const item of pending) {
    out.push(`| ${item.id} | ${item.question_kind} | ${item.learner_message} | ${item.gold_grade} |`);
  }
  out.push("");
  const countsTable = (title: string, counter: Map<string, number>): void => {
    out.push(`## ${title}`);
    out.push("");
    out.push("| value | n |");
    out.push("| --- | ---: |");
    for (const key of [...counter.keys()].sort()) {
      out.push(`| ${key} | ${counter.get(key)} |`);
    }
    out.push("");
  };
  countsTable("question_kind", count(items.map((item) => item.question_kind)));
  countsTable("gold_route", count(items.map((item) => item.gold_route)));
  countsTable(
    "gold_grade (graded turns)",
    count(items.filter((item) => item.gold_grade).map((item) => item.gold_grade as string)),
  );
  countsTable("language", count(items.map((item) => item.language)));
  countsTable("tags", count(items.flatMap((item) => item.tags)));
  const wordAnswers = items.filter((item) => item.question_kind === "word" && item.gold_value);
  const acceptable = wordAnswers.filter((item) => wordAcceptable(item.gold_value, item.accepted!));
  out.push("## word exercise");
  out.push("");
  out.push(`| measure | n |`);
  out.push(`| --- | ---: |`);
  out.push(`| word answers (gold_value filled) | ${wordAnswers.length} |`);
  out.push(`| acceptable (equal to 'walking' or one letter edit away) | ${acceptable.length} |`);
  out.push(`| not acceptable | ${wordAnswers.length - acceptable.length} |`);
  out.push("");

  const byGroup = new Map<string, GeneratedItem[]>();
  for (const item of items) {
    const groupId = item.id.replace(/-\d+$/, "");
    let group = byGroup.get(groupId);
    if (!group) {
      group = [];
      byGroup.set(groupId, group);
    }
    group.push(item);
  }
  for (const [groupId, group] of byGroup) {
    out.push(`## ${groupId} (${group.length} items)`);
    out.push("");
    out.push("| id | kind | bot question | learner message | route | secondary | has_answer | grade or value | tags |");
    out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const item of [...group].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const hasAnswer =
        item.gold_route === "answered" || item.secondary_route === "answered" ? "yes" : "no";
      const gradeOrValue =
        item.question_kind === "word"
          ? item.gold_value === null
            ? "-"
            : `'${item.gold_value}'`
          : item.gold_grade === null
            ? "-"
            : item.gold_grade;
      const message = item.learner_message === "" ? "(empty)" : item.learner_message;
      out.push(
        `| ${item.id} | ${item.question_kind} | ${item.bot_question} | ${message} | ${item.gold_route} | ` +
          `${item.secondary_route ?? "-"} | ${hasAnswer} | ${gradeOrValue} | ${item.tags.join(", ")} |`,
      );
    }
    out.push("");
  }
  return out.join("\n");
}

const MAKE_ARG_DEFS: ArgDef[] = [
  { name: "--out", type: "string", default: "data/core.jsonl", help: "output path" },
  { name: "--seed", type: "int", default: SEED, help: "generator seed" },
  { name: "--check", type: "boolean", default: false, help: "validate + summary only; no file written" },
  { name: "--smoke", type: "boolean", default: false, help: `write the ${SMOKE_TOTAL}-item smoke subset instead of the full set` },
  { name: "--review", type: "string", default: null, help: "also write the REVIEW.md tables to this path" },
];

function main(argv: string[]): number {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(argv, MAKE_ARG_DEFS);
  } catch (exc) {
    printUsage(MAKE_ARG_DEFS);
    console.error((exc as Error).message);
    return 2;
  }

  const full = generate(args["--seed"] as number);
  check(full);
  const items = args["--smoke"] as boolean
    ? full.filter((_, index) => index % 10 === 0)
    : full;
  summarize(items);

  if (args["--check"] as boolean) {
    if (args["--review"]) {
      writeFileSync(args["--review"] as string, renderReview(full), "utf-8");
    }
    return 0;
  }
  const path = args["--out"] as string;
  writeFileSync(path, renderDataset(items), "utf-8");
  // the generated file must satisfy the shared validator
  loadItems(path);
  if (args["--review"]) {
    writeFileSync(args["--review"] as string, renderReview(full), "utf-8");
  }
  const label = args["--smoke"] as boolean ? "smoke subset" : "full set";
  console.log(`\nWrote and validated ${items.length} items (${label}) -> ${path}`);
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
