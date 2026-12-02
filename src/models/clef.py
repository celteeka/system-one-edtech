"""Clef adapter: route, has_answer and grade as decision questions.

By default each task is asked in its own request (variants are registered as
"clef" / "clef-flash"). The bundled variants ("clef-bundled" /
"clef-flash-bundled") keep the original behavior of asking route+grade in a
single call; has_answer is always its own call.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.models.base import Adapter, TaskResult
from src.tasks import GRADE, HAS_ANSWER, HAS_ANSWER_LABELS, ROUTE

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
        "off_topic": "The message is unrelated to the bot's question, or answers a different (e.g. an earlier) question instead of this one.",
    },
}

# A noul is Clef's yes/no question type: it returns the probability that the
# answer is yes, which maps directly onto the has_answer task.
HAS_ANSWER_QUESTION: dict = {
    "type": "noul",
    "instructions": (
        "Does the learner's message contain an answer to the bot's question? "
        "An answer to a different or earlier question does not count. "
        "Confusion, help requests, account or platform requests, and "
        "unrelated messages do not count."
    ),
    "criteria": {
        "true": "The message answers the bot's current question, in English or in Spanish.",
        "false": "The message does not answer this question: it is confusion, a help request, an account request, off-topic, or an answer to a different question.",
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
    tasks = frozenset({ROUTE, HAS_ANSWER, GRADE})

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

    def has_answer(self, item: "Item") -> TaskResult:
        """has_answer is always its own call, as a noul (yes/no) question."""
        call = self._ask(item, {"has_answer": HAS_ANSWER_QUESTION})
        answer = (call.raw.get("answers") or {}).get("has_answer") or {}
        p_yes = answer.get("noul")
        prediction = None
        probabilities = None
        if isinstance(p_yes, (int, float)):
            prediction = "yes" if p_yes >= 0.5 else "no"
            probabilities = {"yes": float(p_yes), "no": 1.0 - float(p_yes)}
        return TaskResult(
            model=self.name,
            model_id=self.model_id,
            task=HAS_ANSWER,
            item_id=item.id,
            prediction=prediction,
            probabilities=probabilities,
            raw=call.raw,
            latency_ms=call.latency_ms,
            total_latency_ms=call.total_latency_ms,
            usage=call.usage,
            error=None if prediction else "missing_answer:has_answer",
            extras={"p_yes": p_yes},
            attempts=call.attempts,
        )

    def grade(self, item: "Item") -> TaskResult:
        if not item.expected_pattern:
            raise ValueError(f"{self.name}: item {item.id} has no expected_pattern to grade")
        call = self._ask(item, {"grade": grade_question(item.expected_pattern)})
        return self._to_result(item, GRADE, "grade", call.raw.get("answers") or {}, call)

    def evaluate(self, item: "Item", tasks: list[str]) -> dict[str, TaskResult]:
        """Default: one call per task (base Adapter behavior). Bundled
        variants batch route+grade into one Clef call; has_answer is always
        asked in its own call."""
        if not self.bundled:
            return super().evaluate(item, tasks)
        unsupported = [task for task in tasks if not self.supports(task)]
        if unsupported:
            raise ValueError(f"{self.name} does not support tasks {unsupported}")
        if GRADE in tasks and not item.expected_pattern:
            raise ValueError(f"{self.name}: item {item.id} has no expected_pattern to grade")
        results: dict[str, TaskResult] = {}
        batchable = [task for task in tasks if task in (ROUTE, GRADE)]
        questions: dict[str, dict] = {}
        if ROUTE in batchable:
            questions["route"] = ROUTE_QUESTION
        if GRADE in batchable:
            questions["grade"] = grade_question(item.expected_pattern)
        if questions:
            call = self._ask(item, questions)
            answers = call.raw.get("answers") or {}
            results.update(
                {task: self._to_result(item, task, task, answers, call) for task in questions}
            )
        if HAS_ANSWER in tasks:
            results[HAS_ANSWER] = self.has_answer(item)
        return results
