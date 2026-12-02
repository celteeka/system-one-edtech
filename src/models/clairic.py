"""Clairic adapter: extract as typed fields.

Keeps Clairic's confidence, p_null and guess in TaskResult.extras.
The state is the learner message only, because text answer spans index
into the state string.

The "-norm" variants (clairic-norm / clairic-flash-norm) preprocess the
learner message for zip questions only: spelled digits (English and Spanish)
are mapped to digits and spaces/dashes between digit groups are collapsed,
so "94 402" and "nine four four zero two" become "94402" before extraction.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from src.models.base import Adapter, TaskResult
from src.tasks import EXTRACT

if TYPE_CHECKING:
    from src.client import WorkersAIClient
    from src.dataset import Item

MODEL_IDS = {
    "clairic": "@cf/cloudflare/clairic",
    "clairic-flash": "@cf/cloudflare/clairic-flash",
}
_SELECTORS = {"clairic": "clairic", "clairic-flash": "clairic-flash"}

# Light per-question hints so Clairic's typed fields can do their job.
_ZIP_PATTERN = r"^\d{5}(-\d{4})?$"

_EXTRA_KEYS = ("confidence", "p_null", "guess", "span", "valid", "failure_reason")

# Spelled digits, English and Spanish ("oh" as spoken zero).
_DIGIT_WORDS = {
    "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
    "oh": "0",
    "cero": "0", "uno": "1", "dos": "2", "tres": "3", "cuatro": "4",
    "cinco": "5", "seis": "6", "siete": "7", "ocho": "8", "nueve": "9",
}


def normalize_zip_message(message: str) -> str:
    """Preprocess a learner message for zip extraction. Pure.

    Maps spelled digits (whole words, English and Spanish, case-insensitive)
    to digits, then collapses spaces and dashes between digit groups:
    "94 402" -> "94402", "nine four four zero two" -> "94402",
    "nueve cuatro cero dos uno" -> "94021". Words that merely contain digit
    words ("someone") are left alone.
    """
    def _replace(match: re.Match[str]) -> str:
        return _DIGIT_WORDS.get(match.group(0).casefold(), match.group(0))

    text = re.sub(r"[A-Za-zÀ-ÿ]+", _replace, message)
    text = re.sub(r"(?<=\d)[\s-]+(?=\d)", "", text)
    return text


def _is_zip_question(item: "Item") -> bool:
    return "zip" in item.bot_question.lower()


def _field_spec(item: "Item") -> dict:
    spec: dict = {
        "type": "text",
        "instructions": (
            "The learner's answer to the survey question "
            f"\"{item.bot_question}\" (for example their name or zip code), "
            "or null if the reply does not give it."
        ),
    }
    if _is_zip_question(item):
        spec["pattern"] = _ZIP_PATTERN
    return spec


class ClairicAdapter(Adapter):
    tasks = frozenset({EXTRACT})

    def __init__(
        self, name: str, client: "WorkersAIClient", *, normalize_zip: bool = False
    ) -> None:
        self.name = name
        base = name.removesuffix("-norm")
        self.model_id = MODEL_IDS[base]
        self.selector = _SELECTORS[base]
        self.client = client
        self.normalize_zip = normalize_zip

    @property
    def settings(self) -> dict:
        return {
            "provider": "cloudflare-workers",
            "model": self.model_id,
            "normalize_zip": self.normalize_zip,
        }

    def extract(self, item: "Item") -> TaskResult:
        state = item.learner_message
        preprocessed = False
        if self.normalize_zip and _is_zip_question(item):
            state = normalize_zip_message(state)
            preprocessed = True
        call = self.client.run(
            self.model_id,
            {
                "model": self.selector,
                "state": state,
                "fields": {"value": _field_spec(item)},
            },
        )
        answer = (call.raw.get("answers") or {}).get("value") or {}
        value = answer.get("value")
        prediction = None if value is None else str(value)
        error = None
        if value is None and answer.get("failure_reason"):
            error = f"extraction_failure:{answer['failure_reason']}"
        extras = {key: answer[key] for key in _EXTRA_KEYS if key in answer}
        if preprocessed:
            extras["preprocessed_message"] = state
        return TaskResult(
            model=self.name,
            model_id=self.model_id,
            task=EXTRACT,
            item_id=item.id,
            prediction=prediction,
            probabilities=None,
            raw=call.raw,
            latency_ms=call.latency_ms,
            total_latency_ms=call.total_latency_ms,
            usage=call.usage,
            error=error,
            extras=extras,
            attempts=call.attempts,
        )
