"""Common result type and adapter interface."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from src.dataset import Item


@dataclass
class TaskResult:
    """One (model, task, item) outcome.

    prediction: the predicted label or extracted value (None on failure).
    probabilities: one probability per label when available, else None.
    raw: the full model response as a dict.
    extras: approach-specific fields (confidence, p_null, guess, ...).
    """

    model: str
    model_id: str
    task: str
    item_id: str
    prediction: str | None = None
    probabilities: dict[str, float] | None = None
    raw: dict = field(default_factory=dict)
    latency_ms: float | None = None  # successful attempt only
    total_latency_ms: float | None = None  # including retries and backoff
    usage: dict = field(default_factory=dict)
    error: str | None = None
    extras: dict = field(default_factory=dict)
    attempts: int = 1  # HTTP attempts behind this result, including retries


class Adapter:
    """One adapter per model/approach. Subclasses set name, model_id, tasks."""

    name: str = ""
    model_id: str = ""
    tasks: frozenset[str] = frozenset()

    @property
    def settings(self) -> dict:
        """Request settings used for every call; recorded in results."""
        return {"model": self.model_id}

    def supports(self, task: str) -> bool:
        return task in self.tasks

    def route(self, item: "Item") -> TaskResult:
        raise NotImplementedError(f"{self.name} does not support route")

    def extract(self, item: "Item") -> TaskResult:
        raise NotImplementedError(f"{self.name} does not support extract")

    def grade(self, item: "Item") -> TaskResult:
        raise NotImplementedError(f"{self.name} does not support grade")

    def evaluate(self, item: "Item", tasks: list[str]) -> dict[str, TaskResult]:
        """Run the requested tasks for one item. Default: one call per task.

        Adapters that can answer several tasks in a single API call
        override this (see ClefAdapter).
        """
        unsupported = [task for task in tasks if not self.supports(task)]
        if unsupported:
            raise ValueError(f"{self.name} does not support tasks {unsupported}")
        return {task: getattr(self, task)(item) for task in tasks}
