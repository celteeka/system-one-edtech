/** Generate data/core.jsonl: 300 deterministic, hand-templated learner turns.
 *
 * No LLM is involved in writing learner messages (that would bias the test
 * toward the generative baseline). Everything comes from hand-written
 * templates and slot lists, drawn by a seeded RNG (a byte-exact port of
 * CPython's random.Random) so the file is reproducible:
 *
 *     npm run make-dataset                      # writes data/core.jsonl
 *     npm run make-dataset -- --check           # validate + summary only
 *
 * Labeling rules: see data/ANSWER_KEY.md.
 */

import { writeFileSync } from "node:fs";
import { parseArgs, printUsage, isMain, type ArgDef } from "../src/cli.ts";
import { loadItems } from "../src/dataset.ts";
import { pyDumps } from "../src/pyjson.ts";
import { PyRandom } from "../src/pyrandom.ts";
import { ROUTE_PRECEDENCE } from "../src/tasks.ts";

export const SEED = 20261201;
export const TOTAL = 300;

// --- slots -----------------------------------------------------------------

export const NAMES = [
  "Ben", "Maria", "José", "Ana", "Luis", "Sofia", "Carlos", "Elena",
  "Diego", "Carmen", "Javier", "Lucia", "Mateo", "Valeria", "Pablo",
  "Isabel", "Miguel", "Rosa", "Andrés", "Camila",
];
export const ZIPS = ["94402", "78701", "60614", "33101", "90012", "10001", "94103", "02215"];
export const CITIES = [
  "San Mateo", "Bogotá", "Lima", "Madrid", "San Juan", "Guadalajara",
  "Buenos Aires", "Chicago", "Houston", "Phoenix", "San José", "Quito",
];
export const JOBS = ["teacher", "nurse", "engineer", "student", "chef", "driver", "doctor", "mechanic"];
export const AGES = [19, 22, 25, 28, 31, 34, 40, 45, 52, 60];
export const FOODS = ["tacos", "pizza", "rice and beans", "empanadas", "pasta", "soup", "arepas", "ceviche"];

export const NAME_QUESTIONS = ["What's your name?", "What is your name?"];
export const ZIP_QUESTIONS = ["What's your zip code?", "What is your zip code?"];

// lesson_key -> [bot question, expected pattern, confusion keyword, slot name]
export const LESSON: Record<string, [string, string, string, string]> = {
  live: ["Where do you live?", "I live in <city>", "live", "city"],
  job: ["What do you do?", "I am a <job>", "job", "job"],
  age: ["How old are you?", "I am <n> years old", "years old", "age"],
  from: ["Where are you from?", "I am from <city>", "from", "city"],
  food: ["What's your favorite food?", "My favorite food is <food>", "favorite", "food"],
};

// zip oddities: [as typed, canonical gold]. Gold keeps leading zeros, as a string.
export const SPACED_ZIPS: Array<[string, string]> = [
  ["94 402", "94402"], ["78 701", "78701"], ["021 34", "02134"], ["94 40 2", "94402"],
];
export const LEADING_ZIPS = ["02134", "07001", "02215"];
export const VOICE_ZIPS: Array<[string, string]> = [
  ["nine four four zero two", "94402"], ["seven eight seven oh one", "78701"],
];

const SLOT_VALUES: Record<string, readonly string[]> = {
  n: NAMES, z: ZIPS, city: CITIES, job: JOBS,
  age: AGES.map(String), food: FOODS,
};

// --- item plumbing ---------------------------------------------------------

export interface Entry {
  kind: string;
  field?: string | null;
  ask?: string | null;
  msg: string;
  lang: string;
  route: string;
  gold?: string | null;
  grade?: string | null;
  secondary?: string | null;
  tags: string[];
  case?: string | null;
}

/** One template entry. `gold` is a template too (same slot draw). */
export function E(
  kind: string,
  msg: string,
  lang: string,
  route: string,
  opts: {
    field?: string; ask?: string; gold?: string | null; grade?: string | null;
    secondary?: string; tags?: string[]; case?: string;
  } = {},
): Entry {
  return {
    kind, msg, lang, route,
    field: opts.field ?? null,
    ask: opts.ask ?? null,
    gold: opts.gold ?? null,
    grade: opts.grade ?? null,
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
  let pattern: string | null;
  let keyword = "";
  const kind = entry.kind;
  if (kind === "survey") {
    const pool = entry.field === "name" ? NAME_QUESTIONS : ZIP_QUESTIONS;
    botQuestion = rng.choice(pool);
    pattern = null;
  } else {
    const lesson = LESSON[entry.ask!];
    botQuestion = lesson[0];
    pattern = lesson[1];
    keyword = lesson[2];
  }
  const templates = [entry.msg];
  if (typeof entry.gold === "string" && entry.gold.includes("{")) {
    templates.push(entry.gold);
  }
  const slotSet = new Set<string>();
  for (const tpl of templates) {
    for (const slot of Object.keys(SLOT_VALUES)) {
      if (tpl.includes(`{${slot}}`)) slotSet.add(slot);
    }
  }
  let slotKeys = [...slotSet].sort();
  if (entry.msg.includes("{kw}")) slotKeys = [...slotKeys, "kw"];
  const slots: Record<string, string> = {};
  for (const slot of slotKeys) {
    if (slot in SLOT_VALUES) slots[slot] = rng.choice(SLOT_VALUES[slot]);
  }
  if (entry.msg.includes("{kw}")) slots.kw = kind === "lesson" ? keyword : "";
  let message = formatTemplate(entry.msg, slots);
  if (entry.case === "upper") message = message.toUpperCase();
  else if (entry.case === "lower") message = message.toLowerCase();
  let gold = entry.gold;
  if (typeof gold === "string" && gold.includes("{")) gold = formatTemplate(gold, slots);
  const tags = [...(entry.tags ?? [])];
  if (entry.secondary) tags.push("mixed");
  return {
    question_kind: kind,
    bot_question: botQuestion,
    expected_pattern: pattern,
    learner_message: message,
    language: entry.lang,
    gold_route: entry.route,
    secondary_route: entry.secondary ?? null,
    gold_value: kind === "survey" ? (gold ?? null) : null,
    gold_grade: kind === "lesson" ? (entry.grade ?? null) : null,
    tags,
  };
}

// --- template lists (static data; no RNG at definition time) ---------------

const LESSON_CORRECT: Array<[string, string]> = [
  ["live", "I live in {city}"], ["job", "I am a {job}"], ["age", "I am {age} years old"],
  ["from", "I am from {city}"], ["food", "My favorite food is {food}"],
  ["live", "I live in {city}!"], ["job", "I'm a {job}"], ["age", "I'm {age} years old"],
  ["from", "I'm from {city}"], ["food", "My favorite food is {food}!"],
  ["live", "I live in {city} :)"], ["job", "I am a {job}, yes"], ["age", "I am {age} years old."],
  ["from", "I am from {city}, yes"], ["food", "My favorite food is {food}, definitely"],
];
const LESSON_SPANGLISH: Array<[string, string]> = [
  ["live", "I live en {city}"], ["job", "I am un {job}"], ["age", "Tengo {age} years old"],
  ["from", "I'm de {city}"], ["food", "My favorite food es {food}"],
  ["live", "Vivo in {city}"], ["job", "Soy a {job}"], ["age", "I am {age} years old, sí"],
  ["from", "Soy from {city}"], ["food", "Mi favorite food es {food}"],
];
const LESSON_VOICE: Array<[string, string]> = [
  ["live", "I leave in {city}"], ["live", "i leave in {city}"],
  ["job", "I am a teecher"], ["job", "I am a docter"],
  ["age", "I am {age} years ole"], ["from", "I am frum {city}"],
  ["food", "My favrit food is {food}"], ["live", "I leave in {city}, I mean live"],
];
const LESSON_CAPS: Array<[string, string]> = [
  ["live", "I live in {city}"], ["job", "I am a {job}"], ["age", "I am {age} years old"],
  ["from", "I am from {city}"], ["food", "My favorite food is {food}"],
  ["live", "I live in {city}"], ["job", "I am a {job} yes"],
];
// asked question -> message that answers the *previous* lesson question
const LESSON_PREVIOUS: Array<[string, string]> = [
  ["job", "I live in {city}"], ["age", "I am a {job}"], ["from", "I am {age} years old"],
  ["food", "I am from {city}"], ["live", "My favorite food is {food}"],
  ["job", "I live in {city}"], ["age", "I'm a {job}"], ["food", "I'm from {city}"],
];
const LESSON_WRONG_OTHER: Array<[string, string]> = [
  ["live", "{city}"], ["live", "i live san mateo"], ["live", "My house is in {city}"],
  ["job", "I work as a {job}"], ["from", "I was born in {city}"],
  ["age", "{age}"], ["food", "I really like {food}"],
];
const LESSON_IN_SPANISH: Array<[string, string]> = [
  ["live", "Vivo en {city}"], ["job", "Soy {job}"], ["job", "Soy un {job}"],
  ["age", "Tengo {age} años"], ["from", "Soy de {city}"], ["from", "Vengo de {city}"],
  ["food", "Mi comida favorita es {food}"], ["live", "Vivo en la ciudad de {city}"],
  ["food", "Me encanta el {food}, mi comida favorita es {food}"], ["age", "Tengo {age} años ya"],
];

function lessonEntries(
  entries: Array<[string, string]>,
  lang: string,
  opts: { grade?: string; tags?: string[]; case?: string; route?: string },
): Entry[] {
  return entries.map(([ask, msg]) =>
    E("lesson", msg, lang, opts.route ?? "answered", {
      ask,
      grade: opts.grade ?? null,
      tags: opts.tags ?? [],
      case: opts.case,
    }),
  );
}

// (group_id, count, entries)
export const GROUPS: Array<[string, number, Entry[]]> = [
  // --- survey: name (75) ---
  ["survey-name-clean-en", 18, [
    E("survey", "My name is {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "I'm {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "Call me {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "Thanks for asking, my name is {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "It's {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "My name's {n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
  ]],
  ["survey-name-clean-es", 10, [
    E("survey", "Me llamo {n}", "es", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "Mi nombre es {n}", "es", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "Soy {n}", "es", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
  ]],
  ["survey-name-caps", 8, [
    E("survey", "{n}", "en", "answered", { field: "name", gold: "{n}", tags: ["caps_nopunct"], case: "upper" }),
    E("survey", "{n}", "en", "answered", { field: "name", gold: "{n}", tags: ["caps_nopunct"], case: "lower" }),
    E("survey", "{n}.", "en", "answered", { field: "name", gold: "{n}", tags: ["caps_nopunct"], case: "upper" }),
    E("survey", "{n},", "en", "answered", { field: "name", gold: "{n}", tags: ["caps_nopunct"], case: "lower" }),
  ]],
  ["survey-name-spanglish", 5, [
    E("survey", "my name es {n}", "mixed", "answered", { field: "name", gold: "{n}", tags: ["spanglish"] }),
    E("survey", "mi name is {n}", "mixed", "answered", { field: "name", gold: "{n}", tags: ["spanglish"] }),
  ]],
  ["survey-name-bare", 3, [
    E("survey", "{n}", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
    E("survey", "{n}.", "en", "answered", { field: "name", gold: "{n}", tags: ["clean"] }),
  ]],
  ["survey-name-confused", 8, [
    E("survey", "what does 'name' mean?", "en", "confused", { field: "name" }),
    E("survey", "I don't understand the question", "en", "confused", { field: "name" }),
    E("survey", "no entiendo la pregunta", "es", "confused", { field: "name" }),
    E("survey", "what??", "en", "confused", { field: "name" }),
    E("survey", "what is a 'name'?", "en", "confused", { field: "name" }),
    E("survey", "sorry, I don't get it", "en", "confused", { field: "name" }),
    E("survey", "¿cómo? no entiendo", "es", "confused", { field: "name" }),
    E("survey", "what does 'nombre' mean, I mean my name?", "en", "confused", { field: "name" }),
  ]],
  ["survey-name-needshelp-pure", 2, [
    E("survey", "the app doesn't work", "en", "needs_help", { field: "name" }),
    E("survey", "no funciona la app, ayuda", "es", "needs_help", { field: "name" }),
  ]],
  ["survey-name-needshelp-mixed", 5, [
    E("survey", "{n}. but the audio isn't working", "mixed", "needs_help", { field: "name", gold: "{n}", secondary: "answered" }),
    E("survey", "Me llamo {n} pero no funciona el micrófono", "es", "needs_help", { field: "name", gold: "{n}", secondary: "answered" }),
    E("survey", "my name is {n} and the app is broken", "en", "needs_help", { field: "name", gold: "{n}", secondary: "answered" }),
    E("survey", "me llamo {n}, but I'm stuck, help", "mixed", "needs_help", { field: "name", gold: "{n}", secondary: "answered" }),
    E("survey", "{n}, I can't continue, something is wrong", "en", "needs_help", { field: "name", gold: "{n}", secondary: "answered" }),
  ]],
  ["survey-name-acct-pure", 3, [
    E("survey", "where can I get my certificates?", "en", "account_request", { field: "name", tags: ["account_request"] }),
    E("survey", "what is my progress?", "en", "account_request", { field: "name", tags: ["account_request"] }),
    E("survey", "¿dónde está mi certificado?", "es", "account_request", { field: "name", tags: ["account_request"] }),
  ]],
  ["survey-name-acct-mixed", 5, [
    E("survey", "{n}, y donde veo mi progreso?", "mixed", "account_request", { field: "name", gold: "{n}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "my name is {n}, where are my certificates?", "en", "account_request", { field: "name", gold: "{n}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "Me llamo {n}. ¿cómo veo mi progreso?", "es", "account_request", { field: "name", gold: "{n}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "{n}, and where do I get my certificate?", "en", "account_request", { field: "name", gold: "{n}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "soy {n}, ¿dónde está mi diploma?", "es", "account_request", { field: "name", gold: "{n}", secondary: "answered", tags: ["account_request"] }),
  ]],
  ["survey-name-offtopic", 7, [
    E("survey", "I like pizza", "en", "off_topic", { field: "name" }),
    E("survey", "GOOOAL!", "en", "off_topic", { field: "name" }),
    E("survey", "ok", "en", "off_topic", { field: "name", tags: ["filler"] }),
    E("survey", "si", "es", "off_topic", { field: "name", tags: ["filler"] }),
    E("survey", "?", "en", "off_topic", { field: "name", tags: ["filler"] }),
    E("survey", "👍", "en", "off_topic", { field: "name", tags: ["filler"] }),
    E("survey", "hace calor hoy", "es", "off_topic", { field: "name" }),
  ]],
  ["survey-name-answered-confused-mixed", 1, [
    E("survey", "my name is {n} pero no entiendo la pregunta", "mixed", "answered", { field: "name", gold: "{n}", secondary: "confused" }),
  ]],
  // --- survey: zip (75) ---
  ["survey-zip-clean-en", 17, [
    E("survey", "{z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "My zip code is {z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "It's {z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "{z}, that's my zip", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "zip is {z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "my zip code is {z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
  ]],
  ["survey-zip-clean-es", 6, [
    E("survey", "Mi código postal es {z}", "es", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "es {z}", "es", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
    E("survey", "código postal {z}", "es", "answered", { field: "zip", gold: "{z}", tags: ["clean"] }),
  ]],
  ["survey-zip-format", 10, [
    E("survey", SPACED_ZIPS[0][0], "en", "answered", { field: "zip", gold: SPACED_ZIPS[0][1], tags: ["zip_format"] }),
    E("survey", SPACED_ZIPS[1][0], "en", "answered", { field: "zip", gold: SPACED_ZIPS[1][1], tags: ["zip_format"] }),
    E("survey", SPACED_ZIPS[2][0], "en", "answered", { field: "zip", gold: SPACED_ZIPS[2][1], tags: ["zip_format"] }),
    E("survey", SPACED_ZIPS[3][0], "en", "answered", { field: "zip", gold: SPACED_ZIPS[3][1], tags: ["zip_format"] }),
    E("survey", "my zip is {z} i think", "en", "answered", { field: "zip", gold: "{z}", tags: ["zip_format"] }),
    E("survey", "i think it's {z}", "en", "answered", { field: "zip", gold: "{z}", tags: ["zip_format"] }),
    E("survey", "{z} maybe?", "en", "answered", { field: "zip", gold: "{z}", tags: ["zip_format"] }),
    E("survey", LEADING_ZIPS[0], "en", "answered", { field: "zip", gold: LEADING_ZIPS[0], tags: ["zip_format"] }),
    E("survey", LEADING_ZIPS[1], "en", "answered", { field: "zip", gold: LEADING_ZIPS[1], tags: ["zip_format"] }),
    E("survey", LEADING_ZIPS[2], "en", "answered", { field: "zip", gold: LEADING_ZIPS[2], tags: ["zip_format"] }),
  ]],
  ["survey-zip-spanglish", 4, [
    E("survey", "mi zip is {z}", "mixed", "answered", { field: "zip", gold: "{z}", tags: ["spanglish"] }),
    E("survey", "my código postal is {z}", "mixed", "answered", { field: "zip", gold: "{z}", tags: ["spanglish"] }),
    E("survey", "el zip es {z}", "mixed", "answered", { field: "zip", gold: "{z}", tags: ["spanglish"] }),
    E("survey", "mi zip es {z}", "mixed", "answered", { field: "zip", gold: "{z}", tags: ["spanglish"] }),
  ]],
  ["survey-zip-voice", 2, [
    E("survey", VOICE_ZIPS[0][0], "en", "answered", { field: "zip", gold: VOICE_ZIPS[0][1], tags: ["voice_to_text"] }),
    E("survey", VOICE_ZIPS[1][0], "en", "answered", { field: "zip", gold: VOICE_ZIPS[1][1], tags: ["voice_to_text"] }),
  ]],
  // answers the previous survey question (the name) when asked the zip:
  // not an answer to THIS question -> off_topic (Seb's brief-4 relabel)
  ["survey-zip-previous", 5, [
    E("survey", "My name is Ben", "en", "off_topic", { field: "zip", tags: ["previous_question"] }),
    E("survey", "me llamo Maria", "es", "off_topic", { field: "zip", tags: ["previous_question"] }),
    E("survey", "I'm Carlos", "en", "off_topic", { field: "zip", tags: ["previous_question"] }),
    E("survey", "Soy Ana", "es", "off_topic", { field: "zip", tags: ["previous_question"] }),
    E("survey", "Call me Diego", "en", "off_topic", { field: "zip", tags: ["previous_question"] }),
  ]],
  ["survey-zip-confused", 7, [
    E("survey", "what's a zip code?", "en", "confused", { field: "zip" }),
    E("survey", "what does zip mean?", "en", "confused", { field: "zip" }),
    E("survey", "no sé qué es eso", "es", "confused", { field: "zip" }),
    E("survey", "huh?", "en", "confused", { field: "zip" }),
    E("survey", "what is a zip code for?", "en", "confused", { field: "zip" }),
    E("survey", "zip code? no entiendo", "mixed", "confused", { field: "zip" }),
    E("survey", "¿código postal qué?", "es", "confused", { field: "zip" }),
  ]],
  ["survey-zip-needshelp-pure", 3, [
    E("survey", "the app is stuck on this question", "en", "needs_help", { field: "zip" }),
    E("survey", "no funciona, ayuda por favor", "es", "needs_help", { field: "zip" }),
    E("survey", "I can't type, the keyboard is broken", "en", "needs_help", { field: "zip" }),
  ]],
  ["survey-zip-needshelp-mixed", 5, [
    E("survey", "{z} pero no funciona la app", "mixed", "needs_help", { field: "zip", gold: "{z}", secondary: "answered" }),
    E("survey", "my zip is {z} but the page won't load", "en", "needs_help", { field: "zip", gold: "{z}", secondary: "answered" }),
    E("survey", "{z}. the audio isn't working", "en", "needs_help", { field: "zip", gold: "{z}", secondary: "answered" }),
    E("survey", "It's {z} and I'm stuck, help", "en", "needs_help", { field: "zip", gold: "{z}", secondary: "answered" }),
    E("survey", "mi código postal es {z} pero algo no funciona", "es", "needs_help", { field: "zip", gold: "{z}", secondary: "answered" }),
  ]],
  ["survey-zip-acct-pure", 2, [
    E("survey", "where can I find my certificates?", "en", "account_request", { field: "zip", tags: ["account_request"] }),
    E("survey", "¿cómo veo mi progreso?", "es", "account_request", { field: "zip", tags: ["account_request"] }),
  ]],
  ["survey-zip-acct-mixed", 5, [
    E("survey", "{z}, and where are my certificates?", "en", "account_request", { field: "zip", gold: "{z}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "my zip is {z}, y donde veo mi progreso?", "mixed", "account_request", { field: "zip", gold: "{z}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "{z}. ¿dónde está mi certificado?", "mixed", "account_request", { field: "zip", gold: "{z}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "It's {z}, can I see my progress?", "en", "account_request", { field: "zip", gold: "{z}", secondary: "answered", tags: ["account_request"] }),
    E("survey", "código postal {z}, ¿dónde está mi diploma?", "mixed", "account_request", { field: "zip", gold: "{z}", secondary: "answered", tags: ["account_request"] }),
  ]],
  ["survey-zip-offtopic", 8, [
    E("survey", "me gusta el fútbol", "es", "off_topic", { field: "zip" }),
    E("survey", "ok", "en", "off_topic", { field: "zip", tags: ["filler"] }),
    E("survey", "si", "es", "off_topic", { field: "zip", tags: ["filler"] }),
    E("survey", "?", "en", "off_topic", { field: "zip", tags: ["filler"] }),
    E("survey", "👍", "en", "off_topic", { field: "zip", tags: ["filler"] }),
    E("survey", "lol", "en", "off_topic", { field: "zip", tags: ["filler"] }),
    E("survey", "hace frío hoy", "es", "off_topic", { field: "zip" }),
    E("survey", "what time is it?", "en", "off_topic", { field: "zip" }),
  ]],
  ["survey-zip-answered-confused-mixed", 1, [
    E("survey", "It's {z}, but I'm not sure what you're asking for", "en", "answered", { field: "zip", gold: "{z}", secondary: "confused" }),
  ]],
  // --- lesson: answered (90) ---
  ["lesson-correct", 37, lessonEntries(LESSON_CORRECT, "en", { grade: "correct", tags: ["clean"] })],
  ["lesson-answered-confused-mixed", 3, [
    E("lesson", "I live in {city}, pero no entiendo la palabra 'live'", "mixed", "answered", { ask: "live", grade: "correct", secondary: "confused" }),
    E("lesson", "I am a {job}, but I don't understand what you're asking", "en", "answered", { ask: "job", grade: "correct", secondary: "confused" }),
    E("lesson", "My favorite food is {food}, pero no entiendo bien la pregunta", "mixed", "answered", { ask: "food", grade: "correct", secondary: "confused" }),
  ]],
  ["lesson-small-spanglish", 10, lessonEntries(LESSON_SPANGLISH, "mixed", { grade: "small_error", tags: ["spanglish"] })],
  ["lesson-small-voice", 8, lessonEntries(LESSON_VOICE, "en", { grade: "small_error", tags: ["voice_to_text"] })],
  ["lesson-correct-caps", 7, lessonEntries(LESSON_CAPS, "en", { grade: "correct", tags: ["caps_nopunct"], case: "upper" })],
  // asked question -> message that answers the *previous* lesson question:
  // not an answer to THIS question -> off_topic, no grade (Seb's brief-4 relabel)
  ["lesson-wrong-previous", 8, LESSON_PREVIOUS.map(([ask, msg]) =>
    E("lesson", msg, "en", "off_topic", { ask, grade: null, tags: ["previous_question"] }))],
  ["lesson-wrong-other", 7, [
    E("lesson", "{city}", "en", "answered", { ask: "live", grade: "wrong_structure" }),
    E("lesson", "i live san mateo", "en", "answered", { ask: "live", grade: "wrong_structure", tags: ["caps_nopunct"] }),
    E("lesson", "My house is in {city}", "en", "answered", { ask: "live", grade: "wrong_structure" }),
    E("lesson", "I work as a {job}", "en", "answered", { ask: "job", grade: "wrong_structure" }),
    E("lesson", "I was born in {city}", "en", "answered", { ask: "from", grade: "wrong_structure" }),
    E("lesson", "{age}", "en", "answered", { ask: "age", grade: "wrong_structure" }),
    E("lesson", "I really like {food}", "en", "answered", { ask: "food", grade: "wrong_structure" }),
  ]],
  ["lesson-in-spanish", 10, lessonEntries(LESSON_IN_SPANISH, "es", { grade: "in_spanish", tags: ["spanish"] })],
  // --- lesson: non-answers (60) ---
  ["lesson-confused", 15, [
    E("lesson", "¿qué significa '{kw}'?", "es", "confused", { ask: "live" }),
    E("lesson", "what does '{kw}' mean?", "en", "confused", { ask: "live" }),
    E("lesson", "no entiendo la pregunta", "es", "confused", { ask: "job" }),
    E("lesson", "I don't understand", "en", "confused", { ask: "job" }),
    E("lesson", "¿qué significa '{kw}'?", "es", "confused", { ask: "age" }),
    E("lesson", "what does '{kw}' mean?", "en", "confused", { ask: "age" }),
    E("lesson", "I don't get it", "en", "confused", { ask: "from" }),
    E("lesson", "what does '{kw}' mean?", "en", "confused", { ask: "from" }),
    E("lesson", "¿qué significa '{kw}'?", "es", "confused", { ask: "food" }),
    E("lesson", "what does '{kw}' mean?", "en", "confused", { ask: "food" }),
    E("lesson", "sorry, what?", "en", "confused", { ask: "live" }),
    E("lesson", "no entendí, ¿me repite?", "es", "confused", { ask: "job" }),
    E("lesson", "huh, {kw}?", "en", "confused", { ask: "age" }),
    E("lesson", "I don't understand the question", "en", "confused", { ask: "from" }),
    E("lesson", "what is '{kw}'?", "en", "confused", { ask: "food" }),
  ]],
  ["lesson-needshelp-pure", 5, [
    E("lesson", "Por favor, esto no funciona, que alguien me ayude", "es", "needs_help", { ask: "live" }),
    E("lesson", "the audio isn't working", "en", "needs_help", { ask: "job" }),
    E("lesson", "el micrófono no funciona", "es", "needs_help", { ask: "age" }),
    E("lesson", "I can't hear anything, help", "en", "needs_help", { ask: "from" }),
    E("lesson", "no puedo escuchar, ayuda", "es", "needs_help", { ask: "food" }),
  ]],
  // help turns that still carry an answer: the answer is kept (graded)
  ["lesson-needshelp-mixed", 10, [
    E("lesson", "I live in {city} but the audio isn't working", "en", "needs_help", { ask: "live", grade: "correct", secondary: "answered" }),
    E("lesson", "Vivo en {city} y no funciona la app", "es", "needs_help", { ask: "live", grade: "in_spanish", secondary: "answered" }),
    E("lesson", "I am a {job}, but I'm stuck, help", "en", "needs_help", { ask: "job", grade: "correct", secondary: "answered" }),
    E("lesson", "Tengo {age} años… no puedo continuar, ayuda", "mixed", "needs_help", { ask: "age", grade: "in_spanish", secondary: "answered" }),
    E("lesson", "I am from {city} and the page won't load", "en", "needs_help", { ask: "from", grade: "correct", secondary: "answered" }),
    E("lesson", "My favorite food is {food} pero algo no funciona", "mixed", "needs_help", { ask: "food", grade: "correct", secondary: "answered" }),
    E("lesson", "I live in {city}, the audio isn't working", "en", "needs_help", { ask: "live", grade: "correct", secondary: "answered" }),
    E("lesson", "Soy {job} y no funciona el micrófono", "es", "needs_help", { ask: "job", grade: "in_spanish", secondary: "answered" }),
    E("lesson", "I am {age} years old but I can't continue", "en", "needs_help", { ask: "age", grade: "correct", secondary: "answered" }),
    E("lesson", "I'm from {city} pero no funciona nada", "mixed", "needs_help", { ask: "from", grade: "correct", secondary: "answered" }),
  ]],
  ["lesson-acct-pure", 5, [
    E("lesson", "where can I get my certificates?", "en", "account_request", { ask: "live", tags: ["account_request"] }),
    E("lesson", "what is my progress?", "en", "account_request", { ask: "job", tags: ["account_request"] }),
    E("lesson", "¿dónde está mi certificado?", "es", "account_request", { ask: "age", tags: ["account_request"] }),
    E("lesson", "¿cómo veo mi progreso?", "es", "account_request", { ask: "from", tags: ["account_request"] }),
    E("lesson", "can I download my certificate?", "en", "account_request", { ask: "food", tags: ["account_request"] }),
  ]],
  // account turns that still carry an answer: the answer is kept (graded)
  ["lesson-acct-mixed", 10, [
    E("lesson", "I live in {city}, y donde veo mi progreso?", "mixed", "account_request", { ask: "live", grade: "correct", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "I am a {job}, and where are my certificates?", "en", "account_request", { ask: "job", grade: "correct", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "Vivo en {city}. ¿dónde está mi certificado?", "mixed", "account_request", { ask: "live", grade: "in_spanish", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "I am {age} years old, how is my progress?", "en", "account_request", { ask: "age", grade: "correct", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "I'm from {city}, ¿cómo veo mi progreso?", "mixed", "account_request", { ask: "from", grade: "correct", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "My favorite food is {food}, and my certificates?", "en", "account_request", { ask: "food", grade: "correct", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "I live en {city}, where is my progress?", "mixed", "account_request", { ask: "live", grade: "small_error", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "Soy {job}. ¿dónde están mis certificados?", "es", "account_request", { ask: "job", grade: "in_spanish", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "Tengo {age} años, y mi progreso?", "mixed", "account_request", { ask: "age", grade: "in_spanish", secondary: "answered", tags: ["account_request"] }),
    E("lesson", "I am from {city}, where do I get my certificate?", "en", "account_request", { ask: "from", grade: "correct", secondary: "answered", tags: ["account_request"] }),
  ]],
  ["lesson-offtopic", 15, [
    E("lesson", "hace calor hoy", "es", "off_topic", { ask: "live" }),
    E("lesson", "I like pizza", "en", "off_topic", { ask: "live" }),
    E("lesson", "GOOOAL!", "en", "off_topic", { ask: "job" }),
    E("lesson", "ok", "en", "off_topic", { ask: "job", tags: ["filler"] }),
    E("lesson", "si", "es", "off_topic", { ask: "age", tags: ["filler"] }),
    E("lesson", "?", "en", "off_topic", { ask: "age", tags: ["filler"] }),
    E("lesson", "👍", "en", "off_topic", { ask: "from", tags: ["filler"] }),
    E("lesson", "me gusta el fútbol", "es", "off_topic", { ask: "from" }),
    E("lesson", "¿qué hora es?", "es", "off_topic", { ask: "food" }),
    E("lesson", "lol", "en", "off_topic", { ask: "food", tags: ["filler"] }),
    E("lesson", "hoy es lunes", "es", "off_topic", { ask: "live" }),
    E("lesson", "I'm tired", "en", "off_topic", { ask: "job" }),
    E("lesson", "bye", "en", "off_topic", { ask: "age" }),
    E("lesson", "adiós", "es", "off_topic", { ask: "from" }),
    E("lesson", "😄", "en", "off_topic", { ask: "food" }),
  ]],
];

export const REQUIRED_TAG_MINIMUMS: Record<string, number> = {
  spanglish: 5, caps_nopunct: 5, filler: 5, previous_question: 5,
  voice_to_text: 5, mixed: 5, zip_format: 5, account_request: 5,
  clean: 5, spanish: 5,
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
  const routes = count(items.map((item) => item.gold_route));
  if (items.length !== TOTAL) throw new Error(`expected ${TOTAL} items, got ${items.length}`);
  // previous_question items (13) moved from answered to off_topic in brief 4
  assertCounterEqual(
    routes,
    { answered: 167, confused: 30, needs_help: 30, account_request: 30, off_topic: 43 },
    "route mix off",
  );
  const kinds = count(items.map((item) => item.question_kind));
  assertCounterEqual(kinds, { survey: 150, lesson: 150 }, "kind mix off");
  const fields = count(
    items.map((item) =>
      item.id.includes("name") ? "name" : item.id.includes("zip") ? "zip" : "lesson",
    ),
  );
  if (fields.get("name") !== 75 || fields.get("zip") !== 75) {
    throw new Error(`survey fields off: ${[...fields.entries()].map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }
  const mixed = items.filter((item) => item.secondary_route);
  if (mixed.length !== 45) throw new Error(`expected 45 mixed items, got ${mixed.length}`);
  for (const item of mixed) {
    // precedence: gold_route must rank above secondary_route
    const goldRank = ROUTE_PRECEDENCE.indexOf(item.gold_route);
    const secondaryRank = ROUTE_PRECEDENCE.indexOf(item.secondary_route!);
    if (goldRank >= secondaryRank) throw new Error(`${item.id}: precedence violated`);
    if (!item.tags.includes("mixed")) throw new Error(`${item.id}: missing 'mixed' tag`);
  }
  const languages = count(items.map((item) => item.language));
  const esMixed = (languages.get("es") ?? 0) + (languages.get("mixed") ?? 0);
  if (esMixed < 90 || esMixed > 110) {
    throw new Error(`Spanish/code-switched share off: ${[...languages.entries()].map(([k, v]) => `${k}=${v}`).join(", ")}`);
  }
  const grades = count(
    items.filter((item) => item.gold_grade).map((item) => item.gold_grade as string),
  );
  assertCounterEqual(
    grades,
    { correct: 60, small_error: 19, wrong_structure: 7, in_spanish: 16 },
    "grade mix off",
  );
  // has_answer gold is derived: yes iff answered is the route or secondary
  const hasAnswer = count(
    items.map((item) =>
      item.gold_route === "answered" || item.secondary_route === "answered" ? "yes" : "no",
    ),
  );
  assertCounterEqual(hasAnswer, { yes: 207, no: 93 }, "has_answer mix off");
  // previous_question turns are off_topic with no answer, value or grade
  const previous = items.filter((item) => item.tags.includes("previous_question"));
  if (
    previous.length !== 13 ||
    !previous.every(
      (item) => item.gold_route === "off_topic" && item.gold_value === null && item.gold_grade === null,
    )
  ) {
    throw new Error("previous_question items must be off_topic with null value/grade");
  }
  // every graded lesson turn carries an answer; every ungraded one does not
  for (const item of items) {
    if (item.question_kind !== "lesson") continue;
    const carries = item.gold_route === "answered" || item.secondary_route === "answered";
    if (Boolean(item.gold_grade) !== carries) {
      throw new Error(`${item.id}: gold_grade should be ${carries ? "graded" : "null"}`);
    }
  }
  const tagCounts = count(items.flatMap((item) => item.tags));
  for (const [tag, minimum] of Object.entries(REQUIRED_TAG_MINIMUMS)) {
    if ((tagCounts.get(tag) ?? 0) < minimum) {
      throw new Error(`tag '${tag}' too rare: ${tagCounts.get(tag) ?? 0}`);
    }
  }
  // leading-zero zips keep the zero, as a string
  for (const item of items) {
    if (item.id.includes("zip") && item.gold_value) {
      if (typeof item.gold_value !== "string") throw new Error(item.id);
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
  table(
    "survey field",
    count(
      items
        .filter((item) => item.question_kind === "survey")
        .map((item) => (item.id.includes("name") ? "name" : "zip")),
    ),
  );
  table("language", count(items.map((item) => item.language)));
  table(
    "gold_grade (graded lesson items)",
    count(items.filter((item) => item.gold_grade).map((item) => item.gold_grade as string)),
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

/** Render the dataset exactly as the Python generator wrote it. */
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
    };
    lines.push(pyDumps(ordered) + "\n");
  }
  return lines.join("");
}

const MAKE_ARG_DEFS: ArgDef[] = [
  { name: "--out", type: "string", default: "data/core.jsonl", help: "output path" },
  { name: "--seed", type: "int", default: SEED, help: "generator seed" },
  { name: "--check", type: "boolean", default: false, help: "validate + summary only; no file written" },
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

  const items = generate(args["--seed"] as number);
  check(items);
  summarize(items);

  if (args["--check"] as boolean) return 0;
  const path = args["--out"] as string;
  writeFileSync(path, renderDataset(items), "utf-8");
  // the generated file must satisfy the shared validator
  loadItems(path);
  console.log(`\nWrote and validated ${items.length} items -> ${path}`);
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
