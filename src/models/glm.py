"""GLM-5.3 adapter: the same three tasks via prompts asking for JSON.

The baseline runs on Fireworks (OpenAI-compatible chat completions) because
GLM is not available on the Cloudflare Workers Free plan; the transport stays
pluggable, so the same adapter can point back at Workers AI
(@cf/zai-org/glm-5.3) — both speak the OpenAI chat-completions shape.

The base variant ("glm") uses response_format json_object; parse failures are
recorded as failures, never silently retried. The logprobs variant
("glm-logprobs") asks for the bare label word and derives label probabilities
from the first generated token's top_logprobs.
"""

from __future__ import annotations

import json
import math
from typing import TYPE_CHECKING

from src.models.base import Adapter, TaskResult
from src.tasks import EXTRACT, GRADE, HAS_ANSWER, HAS_ANSWER_LABELS, LABELS, ROUTE

if TYPE_CHECKING:
    from src.client import CallResult, FireworksClient, WorkersAIClient
    from src.dataset import Item

FIREWORKS_MODEL_ID = "accounts/fireworks/models/glm-5p3"
WORKERS_MODEL_ID = "@cf/zai-org/glm-5.3"
# Confirmed by the researcher: Fireworks takes the OpenAI-style parameter.
REASONING_PARAM: dict = {"reasoning_effort": "low"}
TOP_LOGPROBS = 5

SYSTEM_JSON = (
    "You are a careful assistant for an English course for Spanish speakers. "
    "Reply with JSON only."
)
SYSTEM_WORD = (
    "You are a careful assistant for an English course for Spanish speakers. "
    "Reply with the label word only."
)

ROUTE_INSTRUCTIONS = """\
Classify the learner's message in this English-course chat turn.

Bot question: {bot_question}
Learner message: {learner_message}

Labels:
- answered: the learner answers the bot's question, in English or in Spanish
- confused: the learner is confused, e.g. asks what a word means or says they do not understand
- needs_help: the learner asks for help or reports that something does not work
- account_request: the learner asks about progress, certificates, their account or the platform
- off_topic: the message is unrelated to the bot's question, or answers a different (e.g. an earlier) question
"""

GRADE_INSTRUCTIONS = """\
Grade the learner's answer to the bot's lesson question.

Bot question: {bot_question}
Expected answer pattern: "{expected_pattern}"
Learner message: {learner_message}

Labels:
- correct: answers in English and follows the expected pattern
- small_error: follows the pattern with a small grammar or spelling mistake
- wrong_structure: in English but does not follow the pattern, or does not answer the question
- in_spanish: answers the question but in Spanish
"""

HAS_ANSWER_INSTRUCTIONS = """\
Decide whether the learner's message contains an answer to the bot's question.

Bot question: {bot_question}
Learner message: {learner_message}

An answer must be to the bot's current question, in English or in Spanish;
an answer to a different or earlier question does not count. Confusion
(e.g. asking what a word means), help requests (e.g. reporting that
something does not work), account or platform requests (progress,
certificates) and unrelated messages do not count.

Labels:
- yes: the message contains an answer to the bot's question
- no: the message does not contain an answer
"""

EXTRACT_INSTRUCTIONS = """\
The bot asked the learner a survey question in an English course.

Survey question: "{bot_question}"
Learner reply: "{learner_message}"

Extract the learner's answer to the survey question (for example a name or a
zip code) as a short string, or null if the reply does not give it.
"""


def parse_json_object(content: str) -> dict:
    """Parse a JSON object; tolerate surrounding prose by taking the outer {}."""
    text = content.strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            raise
        parsed = json.loads(text[start : end + 1])
    if not isinstance(parsed, dict):
        raise json.JSONDecodeError("JSON output is not an object", text, 0)
    return parsed


def label_probabilities_from_logprobs(
    content_logprobs: list[dict],
    labels: tuple[str, ...] | list[str],
    max_positions: int = 3,
) -> dict[str, float] | None:
    """Derive a label distribution from top_logprobs.

    Looks at the first few generated token positions; at each, sums the
    probability mass of candidate tokens that start one of the labels, then
    normalizes over that mass. Approximate: top_logprobs may not cover every
    label, and a multi-token label only exposes its first token.
    """
    for position in content_logprobs[:max_positions]:
        masses = {label: 0.0 for label in labels}
        for candidate in position.get("top_logprobs") or []:
            token = str(candidate.get("token") or "").strip().strip("\"'`,.").casefold()
            if not token:
                continue
            matches = [
                label
                for label in labels
                if label.startswith(token) or token.startswith(label)
            ]
            if len(matches) == 1:  # skip ambiguous prefixes
                masses[matches[0]] += math.exp(candidate.get("logprob", -math.inf))
        total = sum(masses.values())
        if total > 0.0:
            return {label: mass / total for label, mass in masses.items()}
    return None


def _reasoning_info(choice: dict) -> dict:
    """Where the model's reasoning came back, so results can record it."""
    message = choice.get("message") or {}
    reasoning_content = message.get("reasoning_content")
    if reasoning_content:
        return {
            "reasoning_in": "reasoning_content",
            "reasoning_chars": len(str(reasoning_content)),
        }
    content = str(message.get("content") or "")
    if "<think>" in content:
        return {"reasoning_in": "content", "reasoning_chars": len(content)}
    return {"reasoning_in": None, "reasoning_chars": 0}


class GLMAdapter(Adapter):
    tasks = frozenset({ROUTE, HAS_ANSWER, EXTRACT, GRADE})

    def __init__(
        self,
        client: "FireworksClient | WorkersAIClient",
        *,
        name: str = "glm",
        model_id: str = FIREWORKS_MODEL_ID,
        provider: str = "fireworks",
        use_logprobs: bool = False,
    ) -> None:
        self.name = name
        self.model_id = model_id
        self.provider = provider
        self.client = client
        self.use_logprobs = use_logprobs

    @property
    def settings(self) -> dict:
        return {
            "provider": self.provider,
            "model": self.model_id,
            "temperature": 0.0,
            "response_format": None if self.use_logprobs else "json_object",
            "logprobs": self.use_logprobs,
            "top_logprobs": TOP_LOGPROBS if self.use_logprobs else None,
            **REASONING_PARAM,
        }

    def _chat(
        self, system: str, user: str, *, want_logprobs: bool
    ) -> tuple[str | None, dict, "CallResult"]:
        """One chat completion; returns (content, choice, call)."""
        payload: dict = {
            "model": self.model_id,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": 0.0,
        }
        payload.update(REASONING_PARAM)
        if want_logprobs:
            payload["logprobs"] = True
            payload["top_logprobs"] = TOP_LOGPROBS
        else:
            payload["response_format"] = {"type": "json_object"}
        call = self.client.run(self.model_id, payload)
        choice = (call.raw.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        return message.get("content"), choice, call

    def _classify(
        self, item: "Item", task: str, user_body: str, labels: tuple[str, ...]
    ) -> TaskResult:
        if self.use_logprobs:
            # Bare label word, so the first generated token carries the label mass.
            content, choice, call = self._chat(
                SYSTEM_WORD,
                user_body + "\nReply with the label word only.",
                want_logprobs=True,
            )
            label = str(content or "").strip().strip("\"'`.").casefold()
            probabilities = label_probabilities_from_logprobs(
                (choice.get("logprobs") or {}).get("content") or [], labels
            )
            ok = label in labels
            return TaskResult(
                model=self.name,
                model_id=self.model_id,
                task=task,
                item_id=item.id,
                prediction=label if ok else None,
                probabilities=probabilities,
                raw=call.raw,
                latency_ms=call.latency_ms,
                total_latency_ms=call.total_latency_ms,
                usage=call.usage,
                error=None
                if ok
                else f"parse_failure: expected one of {list(labels)}, got {label[:60]!r}",
                extras={"finish_reason": choice.get("finish_reason"), **_reasoning_info(choice)},
                attempts=call.attempts,
            )

        content, choice, call = self._chat(
            SYSTEM_JSON,
            user_body + '\nReply with JSON only: {"label": "<label>"}',
            want_logprobs=False,
        )
        base = dict(
            model=self.name,
            model_id=self.model_id,
            task=task,
            item_id=item.id,
            raw=call.raw,
            latency_ms=call.latency_ms,
            total_latency_ms=call.total_latency_ms,
            usage=call.usage,
            extras={"finish_reason": choice.get("finish_reason"), **_reasoning_info(choice)},
            attempts=call.attempts,
        )
        try:
            parsed = parse_json_object(str(content or ""))
        except (json.JSONDecodeError, ValueError) as exc:
            return TaskResult(
                prediction=None, error=f"parse_failure: {exc}", **base
            )
        label = parsed.get("label")
        if label not in labels:
            return TaskResult(
                prediction=None,
                error=f"invalid_label: {str(label)[:80]!r}",
                **base,
            )
        return TaskResult(prediction=str(label), **base)

    def route(self, item: "Item") -> TaskResult:
        return self._classify(
            item,
            ROUTE,
            ROUTE_INSTRUCTIONS.format(
                bot_question=item.bot_question,
                learner_message=item.learner_message,
            ),
            LABELS[ROUTE],
        )

    def has_answer(self, item: "Item") -> TaskResult:
        return self._classify(
            item,
            HAS_ANSWER,
            HAS_ANSWER_INSTRUCTIONS.format(
                bot_question=item.bot_question,
                learner_message=item.learner_message,
            ),
            HAS_ANSWER_LABELS,
        )

    def grade(self, item: "Item") -> TaskResult:
        if item.gold_grade is None:
            raise ValueError(
                f"{self.name}: item {item.id} has no grade to assess "
                "(gold_grade is null)"
            )
        return self._classify(
            item,
            GRADE,
            GRADE_INSTRUCTIONS.format(
                bot_question=item.bot_question,
                expected_pattern=item.expected_pattern or "",
                learner_message=item.learner_message,
            ),
            LABELS[GRADE],
        )

    def extract(self, item: "Item") -> TaskResult:
        # Free-text extraction has no label set, so the logprobs variant adds
        # nothing here: both variants use the JSON path.
        user = (
            EXTRACT_INSTRUCTIONS.format(
                bot_question=item.bot_question,
                learner_message=item.learner_message,
            )
            + '\nReply with JSON only: {"value": <string or null>}'
        )
        content, choice, call = self._chat(SYSTEM_JSON, user, want_logprobs=False)
        base = dict(
            model=self.name,
            model_id=self.model_id,
            task=EXTRACT,
            item_id=item.id,
            raw=call.raw,
            latency_ms=call.latency_ms,
            total_latency_ms=call.total_latency_ms,
            usage=call.usage,
            extras={"finish_reason": choice.get("finish_reason"), **_reasoning_info(choice)},
            attempts=call.attempts,
        )
        try:
            parsed = parse_json_object(str(content or ""))
        except (json.JSONDecodeError, ValueError) as exc:
            return TaskResult(prediction=None, error=f"parse_failure: {exc}", **base)
        if "value" not in parsed:
            return TaskResult(
                prediction=None, error="invalid_value: no 'value' key", **base
            )
        value = parsed["value"]
        if value is not None and not isinstance(value, (str, int, float)):
            return TaskResult(
                prediction=None,
                error=f"invalid_value: expected string or null, got {type(value).__name__}",
                **base,
            )
        prediction = None if value is None else str(value)
        return TaskResult(prediction=prediction, **base)
