"""Clairic adapter: extract as typed fields.

Keeps Clairic's confidence, p_null and guess in TaskResult.extras.
The state is the learner message only, because text answer spans index
into the state string.
"""

from __future__ import annotations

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


def _field_spec(item: "Item") -> dict:
    spec: dict = {
        "type": "text",
        "instructions": (
            "The learner's answer to the survey question "
            f"\"{item.bot_question}\" (for example their name or zip code), "
            "or null if the reply does not give it."
        ),
    }
    if "zip" in item.bot_question.lower():
        spec["pattern"] = _ZIP_PATTERN
    return spec


class ClairicAdapter(Adapter):
    tasks = frozenset({EXTRACT})

    def __init__(self, name: str, client: "WorkersAIClient") -> None:
        self.name = name
        self.model_id = MODEL_IDS[name]
        self.selector = _SELECTORS[name]
        self.client = client

    @property
    def settings(self) -> dict:
        return {"provider": "cloudflare-workers", "model": self.model_id}

    def extract(self, item: "Item") -> TaskResult:
        call = self.client.run(
            self.model_id,
            {
                "model": self.selector,
                "state": item.learner_message,
                "fields": {"value": _field_spec(item)},
            },
        )
        answer = (call.raw.get("answers") or {}).get("value") or {}
        value = answer.get("value")
        prediction = None if value is None else str(value)
        error = None
        if value is None and answer.get("failure_reason"):
            error = f"extraction_failure:{answer['failure_reason']}"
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
            extras={key: answer[key] for key in _EXTRA_KEYS if key in answer},
            attempts=call.attempts,
        )
