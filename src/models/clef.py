"""Clef adapter: route and grade as decision (choice) questions.

By default route and grade are asked in separate requests (variants are
registered as "clef" / "clef-flash"). The bundled variants
("clef-bundled" / "clef-flash-bundled") keep the original behavior of
asking both questions in a single call, which halves the call count.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.models.base import Adapter, TaskResult
from src.tasks import GRADE, ROUTE

if TYPE_CHECKING:
    from src.client import CallResult, WorkersAIClient
    from src.dataset import Item

MODEL_IDS = {
    "clef": "@cf/cloudflare/clef",
    "clef-flash": "@cf/cloudflare/clef-flash",
}
_SELECTORS = {"clef": "clef", "clef-flash": "clef-flash"}

ROUTE_QUESTION: dict = {
    "type": "choice",
    "instructions": "Classify the learner's message in this English-course chat turn.",
    "criteria": {
        "answered": "The learner answers the bot's question, in English or in Spanish.",
        "confused": "The learner is confused: asks what a word means or says they do not understand.",
        "needs_help": "The learner asks for help or reports that something does not work.",
        "account_request": "The learner asks about progress, certificates, their account or the platform.",
        "off_topic": "The message is unrelated to the bot's question.",
    },
}


def grade_question(expected_pattern: str) -> dict:
    return {
        "type": "choice",
        "instructions": (
            "Grade the learner's answer to the bot's lesson question against the "
            f"expected answer pattern \"{expected_pattern}\"."
        ),
        "criteria": {
            "correct": "Answers in English and follows the expected pattern.",
            "small_error": "Follows the pattern with a small grammar or spelling mistake.",
            "wrong_structure": "In English but does not follow the pattern, or is not an answer to the question.",
            "in_spanish": "Answers the question but in Spanish.",
        },
    }


class ClefAdapter(Adapter):
    tasks = frozenset({ROUTE, GRADE})

    def __init__(
        self,
        name: str,
        client: "WorkersAIClient",
        *,
        bundled: bool = False,
    ) -> None:
        self.name = name
        self.model_id = MODEL_IDS[name.removesuffix("-bundled")]
        self.selector = _SELECTORS[name.removesuffix("-bundled")]
        self.client = client
        self.bundled = bundled

    @property
    def settings(self) -> dict:
        return {
            "provider": "cloudflare-workers",
            "model": self.model_id,
            "bundled_questions": self.bundled,
        }

    def _state(self, item: "Item") -> dict:
        state = {
            "bot_question": item.bot_question,
            "learner_message": item.learner_message,
        }
        if item.expected_pattern:
            state["expected_pattern"] = item.expected_pattern
        return state

    def _ask(self, item: "Item", questions: dict) -> "CallResult":
        return self.client.run(
            self.model_id,
            {
                "model": self.selector,
                "state": self._state(item),
                "questions": questions,
            },
        )

    def _to_result(
        self,
        item: "Item",
        task: str,
        question_id: str,
        answers: dict,
        call: "CallResult",
    ) -> TaskResult:
        answer = answers.get(question_id) or {}
        prediction = answer.get("choice")
        return TaskResult(
            model=self.name,
            model_id=self.model_id,
            task=task,
            item_id=item.id,
            prediction=prediction,
            probabilities=answer.get("probabilities"),
            raw=call.raw,
            latency_ms=call.latency_ms,
            total_latency_ms=call.total_latency_ms,
            usage=call.usage,
            error=None if prediction else f"missing_answer:{question_id}",
            extras={"confidence": answer.get("confidence")},
            attempts=call.attempts,
        )

    def route(self, item: "Item") -> TaskResult:
        call = self._ask(item, {"route": ROUTE_QUESTION})
        return self._to_result(item, ROUTE, "route", call.raw.get("answers") or {}, call)

    def grade(self, item: "Item") -> TaskResult:
        if not item.expected_pattern:
            raise ValueError(f"{self.name}: item {item.id} has no expected_pattern to grade")
        call = self._ask(item, {"grade": grade_question(item.expected_pattern)})
        return self._to_result(item, GRADE, "grade", call.raw.get("answers") or {}, call)

    def evaluate(self, item: "Item", tasks: list[str]) -> dict[str, TaskResult]:
        """Default: one call per task (base Adapter behavior). Bundled
        variants batch every requested question into one Clef call."""
        if not self.bundled:
            return super().evaluate(item, tasks)
        unsupported = [task for task in tasks if not self.supports(task)]
        if unsupported:
            raise ValueError(f"{self.name} does not support tasks {unsupported}")
        if GRADE in tasks and not item.expected_pattern:
            raise ValueError(f"{self.name}: item {item.id} has no expected_pattern to grade")
        questions: dict[str, dict] = {}
        if ROUTE in tasks:
            questions["route"] = ROUTE_QUESTION
        if GRADE in tasks:
            questions["grade"] = grade_question(item.expected_pattern)
        if not questions:
            return {}
        call = self._ask(item, questions)
        answers = call.raw.get("answers") or {}
        return {task: self._to_result(item, task, task, answers, call) for task in questions}
