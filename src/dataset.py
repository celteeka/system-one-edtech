"""JSONL dataset loading and validation."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from src.tasks import (
    EXTRACT,
    GRADE,
    HAS_ANSWER,
    LABELS,
    LANGUAGES,
    ROUTE,
    ROUTE_LABELS,
)

KINDS = ("survey", "lesson")


@dataclass(frozen=True)
class Item:
    id: str
    question_kind: str  # survey | lesson
    bot_question: str
    learner_message: str
    gold_route: str
    language: str = "en"  # en | es | mixed
    expected_pattern: str | None = None  # lesson only
    gold_value: str | None = None  # survey only; null when not given
    gold_grade: str | None = None  # lesson only; null when no answer inside
    secondary_route: str | None = None  # second intent of a mixed item
    tags: tuple[str, ...] = ()

    @property
    def has_answer_gold(self) -> str:
        """Derived gold for the has_answer task: yes iff the turn carries an
        answer (answered is the gold route or the secondary route).

        previous_question turns count as yes for routing consistency (the
        learner is answering, just the wrong/previous question) even though
        their gold_value stays null.
        """
        answered = self.gold_route == "answered" or self.secondary_route == "answered"
        return "yes" if answered else "no"


def tasks_for_item(item: Item) -> list[str]:
    """Route and has_answer apply to every learner message. Extract and grade
    run on every item with a non-null gold, so they are measured
    independently of routing errors."""
    tasks = [ROUTE, HAS_ANSWER]
    if item.question_kind == "survey" and item.gold_value is not None:
        tasks.append(EXTRACT)
    elif item.question_kind == "lesson" and item.gold_grade is not None:
        tasks.append(GRADE)
    return tasks


def load_items(path: str | Path) -> list[Item]:
    """Load and validate a JSONL dataset; raises ValueError with file:line."""
    items: list[Item] = []
    text = Path(path).read_text(encoding="utf-8")
    for line_no, line in enumerate(text.splitlines(), start=1):
        line = line.strip()
        if not line:
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{line_no}: invalid JSON: {exc}") from exc
        items.append(_build(path, line_no, data))
    if not items:
        raise ValueError(f"{path}: no items found")
    return items


def _build(path: str | Path, line_no: int, data: dict) -> Item:
    where = f"{path}:{line_no}"
    for key in ("id", "question_kind", "bot_question", "learner_message", "gold_route"):
        if not data.get(key):
            raise ValueError(f"{where}: missing or empty field {key!r}")
    kind = str(data["question_kind"])
    if kind not in KINDS:
        raise ValueError(f"{where}: question_kind must be one of {KINDS}, got {kind!r}")
    gold_route = str(data["gold_route"])
    if gold_route not in ROUTE_LABELS:
        raise ValueError(
            f"{where}: gold_route must be one of {ROUTE_LABELS}, got {gold_route!r}"
        )
    language = str(data.get("language", "en"))
    if language not in LANGUAGES:
        raise ValueError(
            f"{where}: language must be one of {LANGUAGES}, got {language!r}"
        )
    secondary_route = data.get("secondary_route")
    if secondary_route is not None:
        if secondary_route not in ROUTE_LABELS:
            raise ValueError(
                f"{where}: secondary_route must be one of {ROUTE_LABELS} or null, "
                f"got {secondary_route!r}"
            )
        if secondary_route == gold_route:
            raise ValueError(
                f"{where}: secondary_route must differ from gold_route "
                f"({gold_route!r})"
            )
        if "mixed" not in (data.get("tags") or ()):
            raise ValueError(
                f"{where}: items with secondary_route need the 'mixed' tag"
            )
    item = Item(
        id=str(data["id"]),
        question_kind=kind,
        bot_question=str(data["bot_question"]),
        learner_message=str(data["learner_message"]),
        gold_route=gold_route,
        language=language,
        expected_pattern=data.get("expected_pattern"),
        gold_value=data.get("gold_value"),
        gold_grade=data.get("gold_grade"),
        secondary_route=secondary_route,
        tags=tuple(str(tag) for tag in data.get("tags", ())),
    )
    if kind == "survey":
        # gold_value stays null when the message does not give it.
        if item.expected_pattern:
            raise ValueError(f"{where}: survey items must not have expected_pattern")
    else:
        if not item.expected_pattern:
            raise ValueError(f"{where}: lesson items need expected_pattern")
        carries_answer = gold_route == "answered" or (
            item.secondary_route == "answered"
        )
        if carries_answer:
            # The turn contains an answer (even inside a help/account turn):
            # the answer is kept, so it must be graded.
            if item.gold_grade not in LABELS[GRADE]:
                raise ValueError(
                    f"{where}: lesson items whose route or secondary route is "
                    f"'answered' need a gold_grade from {LABELS[GRADE]}, got "
                    f"{item.gold_grade!r}"
                )
        elif item.gold_grade is not None:
            # No answer inside: grade is null (extract/grade never run).
            raise ValueError(
                f"{where}: lesson items with no answer inside (gold_route "
                f"{gold_route!r}, secondary {item.secondary_route!r}) must have "
                "gold_grade null"
            )
    return item
