#!/usr/bin/env python3
"""Generate data/core.jsonl: 300 deterministic, hand-templated learner turns.

No LLM is involved in writing learner messages (that would bias the test
toward the generative baseline). Everything comes from hand-written templates
and slot lists, drawn by a seeded RNG so the file is reproducible:

    uv run python scripts/make_dataset.py             # writes data/core.jsonl
    uv run python scripts/make_dataset.py --check     # validate + summary only

Labeling rules: see data/ANSWER_KEY.md.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from random import Random

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.dataset import load_items  # noqa: E402  (validation is shared)
from src.tasks import ROUTE_PRECEDENCE  # noqa: E402

SEED = 20261201
TOTAL = 300

# --- slots -----------------------------------------------------------------

NAMES = [
    "Ben", "Maria", "José", "Ana", "Luis", "Sofia", "Carlos", "Elena",
    "Diego", "Carmen", "Javier", "Lucia", "Mateo", "Valeria", "Pablo",
    "Isabel", "Miguel", "Rosa", "Andrés", "Camila",
]
ZIPS = ["94402", "78701", "60614", "33101", "90012", "10001", "94103", "02215"]
CITIES = [
    "San Mateo", "Bogotá", "Lima", "Madrid", "San Juan", "Guadalajara",
    "Buenos Aires", "Chicago", "Houston", "Phoenix", "San José", "Quito",
]
JOBS = ["teacher", "nurse", "engineer", "student", "chef", "driver", "doctor", "mechanic"]
AGES = [19, 22, 25, 28, 31, 34, 40, 45, 52, 60]
FOODS = ["tacos", "pizza", "rice and beans", "empanadas", "pasta", "soup", "arepas", "ceviche"]

NAME_QUESTIONS = ["What's your name?", "What is your name?"]
ZIP_QUESTIONS = ["What's your zip code?", "What is your zip code?"]

# lesson_key -> (bot question, expected pattern, confusion keyword, slot name)
LESSON = {
    "live": ("Where do you live?", "I live in <city>", "live", "city"),
    "job": ("What do you do?", "I am a <job>", "job", "job"),
    "age": ("How old are you?", "I am <n> years old", "years old", "age"),
    "from": ("Where are you from?", "I am from <city>", "from", "city"),
    "food": ("What's your favorite food?", "My favorite food is <food>", "favorite", "food"),
}

# zip oddities: (as typed, canonical gold). Gold keeps leading zeros, as a string.
SPACED_ZIPS = [("94 402", "94402"), ("78 701", "78701"), ("021 34", "02134"), ("94 40 2", "94402")]
LEADING_ZIPS = ["02134", "07001", "02215"]
VOICE_ZIPS = [("nine four four zero two", "94402"), ("seven eight seven oh one", "78701")]

_SLOT_VALUES = {
    "n": NAMES, "z": ZIPS, "city": CITIES, "job": JOBS,
    "age": [str(a) for a in AGES], "food": FOODS,
}


# --- item plumbing ---------------------------------------------------------


def E(kind, msg, lang, route, *, field=None, ask=None, gold=None, grade=None,
      secondary=None, tags=(), case=None):
    """One template entry. `gold` is a template too (same slot draw)."""
    return {
        "kind": kind, "field": field, "ask": ask, "msg": msg, "lang": lang,
        "route": route, "gold": gold, "grade": grade, "secondary": secondary,
        "tags": list(tags), "case": case,
    }


def _entry_fields(entry: dict, rng: Random) -> dict:
    ask = entry.get("ask")
    kind = entry["kind"]
    if kind == "survey":
        pool = NAME_QUESTIONS if entry["field"] == "name" else ZIP_QUESTIONS
        bot_question = rng.choice(pool)
        pattern = None
    else:
        bot_question, pattern, keyword, _ = LESSON[ask]
    templates = [entry["msg"]]
    if isinstance(entry.get("gold"), str) and "{" in entry["gold"]:
        templates.append(entry["gold"])
    slot_keys = sorted(
        {slot for tpl in templates for slot in _SLOT_VALUES if "{" + slot + "}" in tpl}
    )
    if "{kw}" in entry["msg"]:
        slot_keys = slot_keys + ["kw"]
    slots = {slot: rng.choice(_SLOT_VALUES[slot]) for slot in slot_keys if slot in _SLOT_VALUES}
    if "{kw}" in entry["msg"]:
        slots["kw"] = keyword if kind == "lesson" else ""
    message = entry["msg"].format(**slots)
    if entry.get("case") == "upper":
        message = message.upper()
    elif entry.get("case") == "lower":
        message = message.lower()
    gold = entry.get("gold")
    if isinstance(gold, str) and "{" in gold:
        gold = gold.format(**slots)
    tags = list(entry.get("tags", ()))
    if entry.get("secondary"):
        tags.append("mixed")
    return {
        "question_kind": kind,
        "bot_question": bot_question,
        "expected_pattern": pattern,
        "learner_message": message,
        "language": entry["lang"],
        "gold_route": entry["route"],
        "secondary_route": entry.get("secondary"),
        "gold_value": gold if kind == "survey" else None,
        "gold_grade": entry.get("grade") if kind == "lesson" else None,
        "tags": tags,
    }


# --- template lists (static data; no RNG at definition time) ---------------

LESSON_CORRECT = [
    ("live", "I live in {city}"), ("job", "I am a {job}"), ("age", "I am {age} years old"),
    ("from", "I am from {city}"), ("food", "My favorite food is {food}"),
    ("live", "I live in {city}!"), ("job", "I'm a {job}"), ("age", "I'm {age} years old"),
    ("from", "I'm from {city}"), ("food", "My favorite food is {food}!"),
    ("live", "I live in {city} :)"), ("job", "I am a {job}, yes"), ("age", "I am {age} years old."),
    ("from", "I am from {city}, yes"), ("food", "My favorite food is {food}, definitely"),
]
LESSON_SPANGLISH = [
    ("live", "I live en {city}"), ("job", "I am un {job}"), ("age", "Tengo {age} years old"),
    ("from", "I'm de {city}"), ("food", "My favorite food es {food}"),
    ("live", "Vivo in {city}"), ("job", "Soy a {job}"), ("age", "I am {age} years old, sí"),
    ("from", "Soy from {city}"), ("food", "Mi favorite food es {food}"),
]
LESSON_VOICE = [
    ("live", "I leave in {city}"), ("live", "i leave in {city}"),
    ("job", "I am a teecher"), ("job", "I am a docter"),
    ("age", "I am {age} years ole"), ("from", "I am frum {city}"),
    ("food", "My favrit food is {food}"), ("live", "I leave in {city}, I mean live"),
]
LESSON_CAPS = [
    ("live", "I live in {city}"), ("job", "I am a {job}"), ("age", "I am {age} years old"),
    ("from", "I am from {city}"), ("food", "My favorite food is {food}"),
    ("live", "I live in {city}"), ("job", "I am a {job} yes"),
]
# asked question -> message that answers the *previous* lesson question
LESSON_PREVIOUS = [
    ("job", "I live in {city}"), ("age", "I am a {job}"), ("from", "I am {age} years old"),
    ("food", "I am from {city}"), ("live", "My favorite food is {food}"),
    ("job", "I live in {city}"), ("age", "I'm a {job}"), ("food", "I'm from {city}"),
]
LESSON_WRONG_OTHER = [
    ("live", "{city}"), ("live", "i live san mateo"), ("live", "My house is in {city}"),
    ("job", "I work as a {job}"), ("from", "I was born in {city}"),
    ("age", "{age}"), ("food", "I really like {food}"),
]
LESSON_IN_SPANISH = [
    ("live", "Vivo en {city}"), ("job", "Soy {job}"), ("job", "Soy un {job}"),
    ("age", "Tengo {age} años"), ("from", "Soy de {city}"), ("from", "Vengo de {city}"),
    ("food", "Mi comida favorita es {food}"), ("live", "Vivo en la ciudad de {city}"),
    ("food", "Me encanta el {food}, mi comida favorita es {food}"), ("age", "Tengo {age} años ya"),
]

# (group_id, count, entries)
GROUPS: list[tuple[str, int, list[dict]]] = [
    # --- survey: name (75) ---
    ("survey-name-clean-en", 18, [
        E("survey", "My name is {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "I'm {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "Call me {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "Thanks for asking, my name is {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "It's {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "My name's {n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
    ]),
    ("survey-name-clean-es", 10, [
        E("survey", "Me llamo {n}", "es", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "Mi nombre es {n}", "es", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "Soy {n}", "es", "answered", field="name", gold="{n}", tags=["clean"]),
    ]),
    ("survey-name-caps", 8, [
        E("survey", "{n}", "en", "answered", field="name", gold="{n}", tags=["caps_nopunct"], case="upper"),
        E("survey", "{n}", "en", "answered", field="name", gold="{n}", tags=["caps_nopunct"], case="lower"),
        E("survey", "{n}.", "en", "answered", field="name", gold="{n}", tags=["caps_nopunct"], case="upper"),
        E("survey", "{n},", "en", "answered", field="name", gold="{n}", tags=["caps_nopunct"], case="lower"),
    ]),
    ("survey-name-spanglish", 5, [
        E("survey", "my name es {n}", "mixed", "answered", field="name", gold="{n}", tags=["spanglish"]),
        E("survey", "mi name is {n}", "mixed", "answered", field="name", gold="{n}", tags=["spanglish"]),
    ]),
    ("survey-name-bare", 3, [
        E("survey", "{n}", "en", "answered", field="name", gold="{n}", tags=["clean"]),
        E("survey", "{n}.", "en", "answered", field="name", gold="{n}", tags=["clean"]),
    ]),
    ("survey-name-confused", 8, [
        E("survey", "what does 'name' mean?", "en", "confused", field="name"),
        E("survey", "I don't understand the question", "en", "confused", field="name"),
        E("survey", "no entiendo la pregunta", "es", "confused", field="name"),
        E("survey", "what??", "en", "confused", field="name"),
        E("survey", "what is a 'name'?", "en", "confused", field="name"),
        E("survey", "sorry, I don't get it", "en", "confused", field="name"),
        E("survey", "¿cómo? no entiendo", "es", "confused", field="name"),
        E("survey", "what does 'nombre' mean, I mean my name?", "en", "confused", field="name"),
    ]),
    ("survey-name-needshelp-pure", 2, [
        E("survey", "the app doesn't work", "en", "needs_help", field="name"),
        E("survey", "no funciona la app, ayuda", "es", "needs_help", field="name"),
    ]),
    ("survey-name-needshelp-mixed", 5, [
        E("survey", "{n}. but the audio isn't working", "mixed", "needs_help", field="name", gold="{n}", secondary="answered"),
        E("survey", "Me llamo {n} pero no funciona el micrófono", "es", "needs_help", field="name", gold="{n}", secondary="answered"),
        E("survey", "my name is {n} and the app is broken", "en", "needs_help", field="name", gold="{n}", secondary="answered"),
        E("survey", "me llamo {n}, but I'm stuck, help", "mixed", "needs_help", field="name", gold="{n}", secondary="answered"),
        E("survey", "{n}, I can't continue, something is wrong", "en", "needs_help", field="name", gold="{n}", secondary="answered"),
    ]),
    ("survey-name-acct-pure", 3, [
        E("survey", "where can I get my certificates?", "en", "account_request", field="name", tags=["account_request"]),
        E("survey", "what is my progress?", "en", "account_request", field="name", tags=["account_request"]),
        E("survey", "¿dónde está mi certificado?", "es", "account_request", field="name", tags=["account_request"]),
    ]),
    ("survey-name-acct-mixed", 5, [
        E("survey", "{n}, y donde veo mi progreso?", "mixed", "account_request", field="name", gold="{n}", secondary="answered", tags=["account_request"]),
        E("survey", "my name is {n}, where are my certificates?", "en", "account_request", field="name", gold="{n}", secondary="answered", tags=["account_request"]),
        E("survey", "Me llamo {n}. ¿cómo veo mi progreso?", "es", "account_request", field="name", gold="{n}", secondary="answered", tags=["account_request"]),
        E("survey", "{n}, and where do I get my certificate?", "en", "account_request", field="name", gold="{n}", secondary="answered", tags=["account_request"]),
        E("survey", "soy {n}, ¿dónde está mi diploma?", "es", "account_request", field="name", gold="{n}", secondary="answered", tags=["account_request"]),
    ]),
    ("survey-name-offtopic", 7, [
        E("survey", "I like pizza", "en", "off_topic", field="name"),
        E("survey", "GOOOAL!", "en", "off_topic", field="name"),
        E("survey", "ok", "en", "off_topic", field="name", tags=["filler"]),
        E("survey", "si", "es", "off_topic", field="name", tags=["filler"]),
        E("survey", "?", "en", "off_topic", field="name", tags=["filler"]),
        E("survey", "👍", "en", "off_topic", field="name", tags=["filler"]),
        E("survey", "hace calor hoy", "es", "off_topic", field="name"),
    ]),
    ("survey-name-answered-confused-mixed", 1, [
        E("survey", "my name is {n} pero no entiendo la pregunta", "mixed", "answered", field="name", gold="{n}", secondary="confused"),
    ]),
    # --- survey: zip (75) ---
    ("survey-zip-clean-en", 17, [
        E("survey", "{z}", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "My zip code is {z}", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "It's {z}", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "{z}, that's my zip", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "zip is {z}", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "my zip code is {z}", "en", "answered", field="zip", gold="{z}", tags=["clean"]),
    ]),
    ("survey-zip-clean-es", 6, [
        E("survey", "Mi código postal es {z}", "es", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "es {z}", "es", "answered", field="zip", gold="{z}", tags=["clean"]),
        E("survey", "código postal {z}", "es", "answered", field="zip", gold="{z}", tags=["clean"]),
    ]),
    ("survey-zip-format", 10, [
        E("survey", SPACED_ZIPS[0][0], "en", "answered", field="zip", gold=SPACED_ZIPS[0][1], tags=["zip_format"]),
        E("survey", SPACED_ZIPS[1][0], "en", "answered", field="zip", gold=SPACED_ZIPS[1][1], tags=["zip_format"]),
        E("survey", SPACED_ZIPS[2][0], "en", "answered", field="zip", gold=SPACED_ZIPS[2][1], tags=["zip_format"]),
        E("survey", SPACED_ZIPS[3][0], "en", "answered", field="zip", gold=SPACED_ZIPS[3][1], tags=["zip_format"]),
        E("survey", "my zip is {z} i think", "en", "answered", field="zip", gold="{z}", tags=["zip_format"]),
        E("survey", "i think it's {z}", "en", "answered", field="zip", gold="{z}", tags=["zip_format"]),
        E("survey", "{z} maybe?", "en", "answered", field="zip", gold="{z}", tags=["zip_format"]),
        E("survey", LEADING_ZIPS[0], "en", "answered", field="zip", gold=LEADING_ZIPS[0], tags=["zip_format"]),
        E("survey", LEADING_ZIPS[1], "en", "answered", field="zip", gold=LEADING_ZIPS[1], tags=["zip_format"]),
        E("survey", LEADING_ZIPS[2], "en", "answered", field="zip", gold=LEADING_ZIPS[2], tags=["zip_format"]),
    ]),
    ("survey-zip-spanglish", 4, [
        E("survey", "mi zip is {z}", "mixed", "answered", field="zip", gold="{z}", tags=["spanglish"]),
        E("survey", "my código postal is {z}", "mixed", "answered", field="zip", gold="{z}", tags=["spanglish"]),
        E("survey", "el zip es {z}", "mixed", "answered", field="zip", gold="{z}", tags=["spanglish"]),
        E("survey", "mi zip es {z}", "mixed", "answered", field="zip", gold="{z}", tags=["spanglish"]),
    ]),
    ("survey-zip-voice", 2, [
        E("survey", VOICE_ZIPS[0][0], "en", "answered", field="zip", gold=VOICE_ZIPS[0][1], tags=["voice_to_text"]),
        E("survey", VOICE_ZIPS[1][0], "en", "answered", field="zip", gold=VOICE_ZIPS[1][1], tags=["voice_to_text"]),
    ]),
    # answers the previous survey question (the name) when asked the zip:
    # not an answer to THIS question -> off_topic (Seb's brief-4 relabel)
    ("survey-zip-previous", 5, [
        E("survey", "My name is Ben", "en", "off_topic", field="zip", tags=["previous_question"]),
        E("survey", "me llamo Maria", "es", "off_topic", field="zip", tags=["previous_question"]),
        E("survey", "I'm Carlos", "en", "off_topic", field="zip", tags=["previous_question"]),
        E("survey", "Soy Ana", "es", "off_topic", field="zip", tags=["previous_question"]),
        E("survey", "Call me Diego", "en", "off_topic", field="zip", tags=["previous_question"]),
    ]),
    ("survey-zip-confused", 7, [
        E("survey", "what's a zip code?", "en", "confused", field="zip"),
        E("survey", "what does zip mean?", "en", "confused", field="zip"),
        E("survey", "no sé qué es eso", "es", "confused", field="zip"),
        E("survey", "huh?", "en", "confused", field="zip"),
        E("survey", "what is a zip code for?", "en", "confused", field="zip"),
        E("survey", "zip code? no entiendo", "mixed", "confused", field="zip"),
        E("survey", "¿código postal qué?", "es", "confused", field="zip"),
    ]),
    ("survey-zip-needshelp-pure", 3, [
        E("survey", "the app is stuck on this question", "en", "needs_help", field="zip"),
        E("survey", "no funciona, ayuda por favor", "es", "needs_help", field="zip"),
        E("survey", "I can't type, the keyboard is broken", "en", "needs_help", field="zip"),
    ]),
    ("survey-zip-needshelp-mixed", 5, [
        E("survey", "{z} pero no funciona la app", "mixed", "needs_help", field="zip", gold="{z}", secondary="answered"),
        E("survey", "my zip is {z} but the page won't load", "en", "needs_help", field="zip", gold="{z}", secondary="answered"),
        E("survey", "{z}. the audio isn't working", "en", "needs_help", field="zip", gold="{z}", secondary="answered"),
        E("survey", "It's {z} and I'm stuck, help", "en", "needs_help", field="zip", gold="{z}", secondary="answered"),
        E("survey", "mi código postal es {z} pero algo no funciona", "es", "needs_help", field="zip", gold="{z}", secondary="answered"),
    ]),
    ("survey-zip-acct-pure", 2, [
        E("survey", "where can I find my certificates?", "en", "account_request", field="zip", tags=["account_request"]),
        E("survey", "¿cómo veo mi progreso?", "es", "account_request", field="zip", tags=["account_request"]),
    ]),
    ("survey-zip-acct-mixed", 5, [
        E("survey", "{z}, and where are my certificates?", "en", "account_request", field="zip", gold="{z}", secondary="answered", tags=["account_request"]),
        E("survey", "my zip is {z}, y donde veo mi progreso?", "mixed", "account_request", field="zip", gold="{z}", secondary="answered", tags=["account_request"]),
        E("survey", "{z}. ¿dónde está mi certificado?", "mixed", "account_request", field="zip", gold="{z}", secondary="answered", tags=["account_request"]),
        E("survey", "It's {z}, can I see my progress?", "en", "account_request", field="zip", gold="{z}", secondary="answered", tags=["account_request"]),
        E("survey", "código postal {z}, ¿dónde está mi diploma?", "mixed", "account_request", field="zip", gold="{z}", secondary="answered", tags=["account_request"]),
    ]),
    ("survey-zip-offtopic", 8, [
        E("survey", "me gusta el fútbol", "es", "off_topic", field="zip"),
        E("survey", "ok", "en", "off_topic", field="zip", tags=["filler"]),
        E("survey", "si", "es", "off_topic", field="zip", tags=["filler"]),
        E("survey", "?", "en", "off_topic", field="zip", tags=["filler"]),
        E("survey", "👍", "en", "off_topic", field="zip", tags=["filler"]),
        E("survey", "lol", "en", "off_topic", field="zip", tags=["filler"]),
        E("survey", "hace frío hoy", "es", "off_topic", field="zip"),
        E("survey", "what time is it?", "en", "off_topic", field="zip"),
    ]),
    ("survey-zip-answered-confused-mixed", 1, [
        E("survey", "It's {z}, but I'm not sure what you're asking for", "en", "answered", field="zip", gold="{z}", secondary="confused"),
    ]),
    # --- lesson: answered (90) ---
    ("lesson-correct", 37, [
        E("lesson", msg, "en", "answered", ask=ask, grade="correct", tags=["clean"])
        for ask, msg in LESSON_CORRECT
    ]),
    ("lesson-answered-confused-mixed", 3, [
        E("lesson", "I live in {city}, pero no entiendo la palabra 'live'", "mixed", "answered", ask="live", grade="correct", secondary="confused"),
        E("lesson", "I am a {job}, but I don't understand what you're asking", "en", "answered", ask="job", grade="correct", secondary="confused"),
        E("lesson", "My favorite food is {food}, pero no entiendo bien la pregunta", "mixed", "answered", ask="food", grade="correct", secondary="confused"),
    ]),
    ("lesson-small-spanglish", 10, [
        E("lesson", msg, "mixed", "answered", ask=ask, grade="small_error", tags=["spanglish"])
        for ask, msg in LESSON_SPANGLISH
    ]),
    ("lesson-small-voice", 8, [
        E("lesson", msg, "en", "answered", ask=ask, grade="small_error", tags=["voice_to_text"])
        for ask, msg in LESSON_VOICE
    ]),
    ("lesson-correct-caps", 7, [
        # ALL CAPS with intact structure is correct (Seb's decision; in a real
        # product this is a course/account-level setting - the benchmark uses "correct")
        E("lesson", msg, "en", "answered", ask=ask, grade="correct", tags=["caps_nopunct"], case="upper")
        for ask, msg in LESSON_CAPS
    ]),
    # asked question -> message that answers the *previous* lesson question:
    # not an answer to THIS question -> off_topic, no grade (Seb's brief-4 relabel)
    ("lesson-wrong-previous", 8, [
        E("lesson", msg, "en", "off_topic", ask=ask, grade=None, tags=["previous_question"])
        for ask, msg in LESSON_PREVIOUS
    ]),
    ("lesson-wrong-other", 7, [
        E("lesson", "{city}", "en", "answered", ask="live", grade="wrong_structure"),
        E("lesson", "i live san mateo", "en", "answered", ask="live", grade="wrong_structure", tags=["caps_nopunct"]),
        E("lesson", "My house is in {city}", "en", "answered", ask="live", grade="wrong_structure"),
        E("lesson", "I work as a {job}", "en", "answered", ask="job", grade="wrong_structure"),
        E("lesson", "I was born in {city}", "en", "answered", ask="from", grade="wrong_structure"),
        E("lesson", "{age}", "en", "answered", ask="age", grade="wrong_structure"),
        E("lesson", "I really like {food}", "en", "answered", ask="food", grade="wrong_structure"),
    ]),
    ("lesson-in-spanish", 10, [
        E("lesson", msg, "es", "answered", ask=ask, grade="in_spanish", tags=["spanish"])
        for ask, msg in LESSON_IN_SPANISH
    ]),
    # --- lesson: non-answers (60) ---
    ("lesson-confused", 15, [
        E("lesson", "¿qué significa '{kw}'?", "es", "confused", ask="live"),
        E("lesson", "what does '{kw}' mean?", "en", "confused", ask="live"),
        E("lesson", "no entiendo la pregunta", "es", "confused", ask="job"),
        E("lesson", "I don't understand", "en", "confused", ask="job"),
        E("lesson", "¿qué significa '{kw}'?", "es", "confused", ask="age"),
        E("lesson", "what does '{kw}' mean?", "en", "confused", ask="age"),
        E("lesson", "I don't get it", "en", "confused", ask="from"),
        E("lesson", "what does '{kw}' mean?", "en", "confused", ask="from"),
        E("lesson", "¿qué significa '{kw}'?", "es", "confused", ask="food"),
        E("lesson", "what does '{kw}' mean?", "en", "confused", ask="food"),
        E("lesson", "sorry, what?", "en", "confused", ask="live"),
        E("lesson", "no entendí, ¿me repite?", "es", "confused", ask="job"),
        E("lesson", "huh, {kw}?", "en", "confused", ask="age"),
        E("lesson", "I don't understand the question", "en", "confused", ask="from"),
        E("lesson", "what is '{kw}'?", "en", "confused", ask="food"),
    ]),
    ("lesson-needshelp-pure", 5, [
        E("lesson", "Por favor, esto no funciona, que alguien me ayude", "es", "needs_help", ask="live"),
        E("lesson", "the audio isn't working", "en", "needs_help", ask="job"),
        E("lesson", "el micrófono no funciona", "es", "needs_help", ask="age"),
        E("lesson", "I can't hear anything, help", "en", "needs_help", ask="from"),
        E("lesson", "no puedo escuchar, ayuda", "es", "needs_help", ask="food"),
    ]),
    # help turns that still carry an answer: the answer is kept (graded)
    ("lesson-needshelp-mixed", 10, [
        E("lesson", "I live in {city} but the audio isn't working", "en", "needs_help", ask="live", grade="correct", secondary="answered"),
        E("lesson", "Vivo en {city} y no funciona la app", "es", "needs_help", ask="live", grade="in_spanish", secondary="answered"),
        E("lesson", "I am a {job}, but I'm stuck, help", "en", "needs_help", ask="job", grade="correct", secondary="answered"),
        E("lesson", "Tengo {age} años… no puedo continuar, ayuda", "mixed", "needs_help", ask="age", grade="in_spanish", secondary="answered"),
        E("lesson", "I am from {city} and the page won't load", "en", "needs_help", ask="from", grade="correct", secondary="answered"),
        E("lesson", "My favorite food is {food} pero algo no funciona", "mixed", "needs_help", ask="food", grade="correct", secondary="answered"),
        E("lesson", "I live in {city}, the audio isn't working", "en", "needs_help", ask="live", grade="correct", secondary="answered"),
        E("lesson", "Soy {job} y no funciona el micrófono", "es", "needs_help", ask="job", grade="in_spanish", secondary="answered"),
        E("lesson", "I am {age} years old but I can't continue", "en", "needs_help", ask="age", grade="correct", secondary="answered"),
        E("lesson", "I'm from {city} pero no funciona nada", "mixed", "needs_help", ask="from", grade="correct", secondary="answered"),
    ]),
    ("lesson-acct-pure", 5, [
        E("lesson", "where can I get my certificates?", "en", "account_request", ask="live", tags=["account_request"]),
        E("lesson", "what is my progress?", "en", "account_request", ask="job", tags=["account_request"]),
        E("lesson", "¿dónde está mi certificado?", "es", "account_request", ask="age", tags=["account_request"]),
        E("lesson", "¿cómo veo mi progreso?", "es", "account_request", ask="from", tags=["account_request"]),
        E("lesson", "can I download my certificate?", "en", "account_request", ask="food", tags=["account_request"]),
    ]),
    # account turns that still carry an answer: the answer is kept (graded)
    ("lesson-acct-mixed", 10, [
        E("lesson", "I live in {city}, y donde veo mi progreso?", "mixed", "account_request", ask="live", grade="correct", secondary="answered", tags=["account_request"]),
        E("lesson", "I am a {job}, and where are my certificates?", "en", "account_request", ask="job", grade="correct", secondary="answered", tags=["account_request"]),
        E("lesson", "Vivo en {city}. ¿dónde está mi certificado?", "mixed", "account_request", ask="live", grade="in_spanish", secondary="answered", tags=["account_request"]),
        E("lesson", "I am {age} years old, how is my progress?", "en", "account_request", ask="age", grade="correct", secondary="answered", tags=["account_request"]),
        E("lesson", "I'm from {city}, ¿cómo veo mi progreso?", "mixed", "account_request", ask="from", grade="correct", secondary="answered", tags=["account_request"]),
        E("lesson", "My favorite food is {food}, and my certificates?", "en", "account_request", ask="food", grade="correct", secondary="answered", tags=["account_request"]),
        E("lesson", "I live en {city}, where is my progress?", "mixed", "account_request", ask="live", grade="small_error", secondary="answered", tags=["account_request"]),
        E("lesson", "Soy {job}. ¿dónde están mis certificados?", "es", "account_request", ask="job", grade="in_spanish", secondary="answered", tags=["account_request"]),
        E("lesson", "Tengo {age} años, y mi progreso?", "mixed", "account_request", ask="age", grade="in_spanish", secondary="answered", tags=["account_request"]),
        E("lesson", "I am from {city}, where do I get my certificate?", "en", "account_request", ask="from", grade="correct", secondary="answered", tags=["account_request"]),
    ]),
    ("lesson-offtopic", 15, [
        E("lesson", "hace calor hoy", "es", "off_topic", ask="live"),
        E("lesson", "I like pizza", "en", "off_topic", ask="live"),
        E("lesson", "GOOOAL!", "en", "off_topic", ask="job"),
        E("lesson", "ok", "en", "off_topic", ask="job", tags=["filler"]),
        E("lesson", "si", "es", "off_topic", ask="age", tags=["filler"]),
        E("lesson", "?", "en", "off_topic", ask="age", tags=["filler"]),
        E("lesson", "👍", "en", "off_topic", ask="from", tags=["filler"]),
        E("lesson", "me gusta el fútbol", "es", "off_topic", ask="from"),
        E("lesson", "¿qué hora es?", "es", "off_topic", ask="food"),
        E("lesson", "lol", "en", "off_topic", ask="food", tags=["filler"]),
        E("lesson", "hoy es lunes", "es", "off_topic", ask="live"),
        E("lesson", "I'm tired", "en", "off_topic", ask="job"),
        E("lesson", "bye", "en", "off_topic", ask="age"),
        E("lesson", "adiós", "es", "off_topic", ask="from"),
        E("lesson", "😄", "en", "off_topic", ask="food"),
    ]),
]

REQUIRED_TAG_MINIMUMS = {
    "spanglish": 5, "caps_nopunct": 5, "filler": 5, "previous_question": 5,
    "voice_to_text": 5, "mixed": 5, "zip_format": 5, "account_request": 5,
    "clean": 5, "spanish": 5,
}


def generate(seed: int = SEED) -> list[dict]:
    """Build all 300 items deterministically from `seed`."""
    rng = Random(seed)
    items: list[dict] = []
    for group_id, count, entries in GROUPS:
        for i in range(count):
            item = _entry_fields(entries[i % len(entries)], rng)
            item["id"] = f"{group_id}-{i + 1:02d}"
            items.append(item)
    rng.shuffle(items)
    return items


# --- checks and summary ----------------------------------------------------


def check(items: list[dict]) -> None:
    routes = Counter(item["gold_route"] for item in items)
    assert len(items) == TOTAL, f"expected {TOTAL} items, got {len(items)}"
    # previous_question items (13) moved from answered to off_topic in brief 4
    assert routes == Counter(
        {"answered": 167, "confused": 30, "needs_help": 30, "account_request": 30, "off_topic": 43}
    ), f"route mix off: {dict(routes)}"
    kinds = Counter(item["question_kind"] for item in items)
    assert kinds == Counter({"survey": 150, "lesson": 150}), f"kind mix off: {dict(kinds)}"
    fields = Counter(
        "name" if "name" in item["id"] else "zip" if "zip" in item["id"] else "lesson"
        for item in items
    )
    assert fields["name"] == 75 and fields["zip"] == 75, f"survey fields off: {dict(fields)}"
    mixed = [item for item in items if item["secondary_route"]]
    assert len(mixed) == 45, f"expected 45 mixed items, got {len(mixed)}"
    for item in mixed:
        # precedence: gold_route must rank above secondary_route
        gold_rank = ROUTE_PRECEDENCE.index(item["gold_route"])
        secondary_rank = ROUTE_PRECEDENCE.index(item["secondary_route"])
        assert gold_rank < secondary_rank, f"{item['id']}: precedence violated"
        assert "mixed" in item["tags"], f"{item['id']}: missing 'mixed' tag"
    languages = Counter(item["language"] for item in items)
    es_mixed = languages["es"] + languages["mixed"]
    assert 90 <= es_mixed <= 110, f"Spanish/code-switched share off: {dict(languages)}"
    grades = Counter(item["gold_grade"] for item in items if item["gold_grade"])
    assert grades == Counter(
        {"correct": 60, "small_error": 19, "wrong_structure": 7, "in_spanish": 16}
    ), f"grade mix off: {dict(grades)}"
    # has_answer gold is derived: yes iff answered is the route or secondary
    has_answer = Counter(
        "yes"
        if item["gold_route"] == "answered" or item["secondary_route"] == "answered"
        else "no"
        for item in items
    )
    assert has_answer == Counter({"yes": 207, "no": 93}), f"has_answer mix off: {dict(has_answer)}"
    # previous_question turns are off_topic with no answer, value or grade
    previous = [item for item in items if "previous_question" in item["tags"]]
    assert len(previous) == 13 and all(
        item["gold_route"] == "off_topic"
        and item["gold_value"] is None
        and item["gold_grade"] is None
        for item in previous
    ), "previous_question items must be off_topic with null value/grade"
    # every graded lesson turn carries an answer; every ungraded one does not
    for item in items:
        if item["question_kind"] != "lesson":
            continue
        carries = item["gold_route"] == "answered" or item["secondary_route"] == "answered"
        assert bool(item["gold_grade"]) == carries, (
            f"{item['id']}: gold_grade should be {'graded' if carries else 'null'}"
        )
    tag_counts = Counter(tag for item in items for tag in item["tags"])
    for tag, minimum in REQUIRED_TAG_MINIMUMS.items():
        assert tag_counts[tag] >= minimum, f"tag {tag!r} too rare: {tag_counts[tag]}"
    # leading-zero zips keep the zero, as a string
    for item in items:
        if "zip" in item["id"] and item["gold_value"]:
            assert isinstance(item["gold_value"], str), item["id"]
    assert len({item["id"] for item in items}) == TOTAL, "duplicate ids"


def summarize(items: list[dict]) -> None:
    def table(title: str, counter: Counter) -> None:
        print(f"\n{title}")
        for key, count in sorted(counter.items()):
            print(f"  {key:<18} {count:>4}")

    routes = Counter(item["gold_route"] for item in items)
    table("gold_route", routes)
    table("question_kind", Counter(item["question_kind"] for item in items))
    table(
        "survey field",
        Counter("name" if "name" in item["id"] else "zip" for item in items if item["question_kind"] == "survey"),
    )
    table("language", Counter(item["language"] for item in items))
    table("gold_grade (graded lesson items)", Counter(item["gold_grade"] for item in items if item["gold_grade"]))
    table(
        "has_answer (derived)",
        Counter(
            "yes"
            if item["gold_route"] == "answered" or item["secondary_route"] == "answered"
            else "no"
            for item in items
        ),
    )
    mixed = [item for item in items if item["secondary_route"]]
    table(
        "mixed: gold_route / secondary_route",
        Counter(f"{i['gold_route']} / {i['secondary_route']}" for i in mixed),
    )
    table("tags", Counter(tag for item in items for tag in item["tags"]))
    print(f"\ntotal items: {len(items)} (mixed: {len(mixed)})")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="make_dataset", description=__doc__)
    parser.add_argument("--out", default="data/core.jsonl")
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--check", action="store_true", help="validate + summary only; no file written")
    args = parser.parse_args(argv)

    items = generate(args.seed)
    check(items)
    summarize(items)

    if args.check:
        return 0
    path = Path(args.out)
    with path.open("w", encoding="utf-8") as out:
        for item in items:
            ordered = {
                "id": item["id"],
                "question_kind": item["question_kind"],
                "bot_question": item["bot_question"],
                "expected_pattern": item["expected_pattern"],
                "learner_message": item["learner_message"],
                "language": item["language"],
                "gold_route": item["gold_route"],
                "secondary_route": item["secondary_route"],
                "gold_value": item["gold_value"],
                "gold_grade": item["gold_grade"],
                "tags": item["tags"],
            }
            out.write(json.dumps(ordered, ensure_ascii=False) + "\n")
    # the generated file must satisfy the shared validator
    load_items(path)
    print(f"\nWrote and validated {len(items)} items -> {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
