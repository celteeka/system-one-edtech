"""JSONL dataset loading and validation."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from src.tasks import EXTRACT, GRADE, LABELS, ROUTE

KINDS = ("survey", "lesson")


@dataclass(frozen=True)
class Item:
    id: str
    question_kind: str  # survey | lesson
    bot_question: str
    learner_message: str
    gold_route: str
    expected_pattern: str | None = None  # lesson only
    gold_value: str | None = None  # survey only
    gold_grade: str | None = None  # lesson only
    tags: tuple[str, ...] = ()


def tasks_for_item(item: Item) -> list[str]:
    """Route applies to every learner message; extract/grade follow the kind."""
    tasks = [ROUTE]
    tasks.append(EXTRACT if item.question_kind == "survey" else GRADE)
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
    if gold_route not in LABELS[ROUTE]:
        raise ValueError(
            f"{where}: gold_route must be one of {LABELS[ROUTE]}, got {gold_route!r}"
        )
    item = Item(
        id=str(data["id"]),
        question_kind=kind,
        bot_question=str(data["bot_question"]),
        learner_message=str(data["learner_message"]),
        gold_route=gold_route,
        expected_pattern=data.get("expected_pattern"),
        gold_value=data.get("gold_value"),
        gold_grade=data.get("gold_grade"),
        tags=tuple(str(tag) for tag in data.get("tags", ())),
    )
    if kind == "survey" and item.gold_value is None:
        raise ValueError(f"{where}: survey items need gold_value")
    if kind == "lesson":
        if not item.expected_pattern:
            raise ValueError(f"{where}: lesson items need expected_pattern")
        if item.gold_grade not in LABELS[GRADE]:
            raise ValueError(
                f"{where}: gold_grade must be one of {LABELS[GRADE]}, got {item.gold_grade!r}"
            )
    return item
