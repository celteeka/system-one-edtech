"""Adapter registry: every runnable model, by name."""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.models.base import Adapter
from src.models.clef import ClefAdapter
from src.models.clairic import ClairicAdapter
from src.models.glm import GLMAdapter

if TYPE_CHECKING:
    from src.client import WorkersAIClient


def build_registry(client: "WorkersAIClient") -> dict[str, Adapter]:
    adapters: list[Adapter] = [
        ClefAdapter("clef", client),
        ClefAdapter("clef-flash", client),
        ClairicAdapter("clairic", client),
        ClairicAdapter("clairic-flash", client),
        GLMAdapter(client, name="glm"),
        GLMAdapter(client, name="glm-logprobs", use_logprobs=True),
    ]
    return {adapter.name: adapter for adapter in adapters}
