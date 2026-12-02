"""Adapter registry: every runnable model, by name.

Workers AI serves the System One models (clef/clairic); the GLM baseline runs
on Fireworks by default but can be pointed back at Workers AI
(--glm-provider workers). Clients are created by the runner and passed in.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from src.models.base import Adapter
from src.models.clef import ClefAdapter
from src.models.clairic import ClairicAdapter
from src.models.glm import FIREWORKS_MODEL_ID, WORKERS_MODEL_ID, GLMAdapter

if TYPE_CHECKING:
    from src.client import FireworksClient, WorkersAIClient

WORKERS_MODELS = frozenset(
    {
        "clef",
        "clef-flash",
        "clef-bundled",
        "clef-flash-bundled",
        "clairic",
        "clairic-flash",
        "clairic-norm",
        "clairic-flash-norm",
    }
)
GLM_MODELS = frozenset({"glm", "glm-logprobs"})
GLM_PROVIDERS = ("fireworks", "workers")


def build_registry(
    workers_client: "WorkersAIClient | None" = None,
    fireworks_client: "FireworksClient | None" = None,
    glm_provider: str = "fireworks",
) -> dict[str, Adapter]:
    adapters: list[Adapter] = []
    if workers_client is not None:
        adapters.extend(
            [
                ClefAdapter("clef", workers_client),
                ClefAdapter("clef-flash", workers_client),
                ClefAdapter("clef-bundled", workers_client, bundled=True),
                ClefAdapter("clef-flash-bundled", workers_client, bundled=True),
                ClairicAdapter("clairic", workers_client),
                ClairicAdapter("clairic-flash", workers_client),
                ClairicAdapter("clairic-norm", workers_client, normalize_zip=True),
                ClairicAdapter("clairic-flash-norm", workers_client, normalize_zip=True),
            ]
        )
    if glm_provider == "fireworks":
        glm_client, model_id = fireworks_client, FIREWORKS_MODEL_ID
    elif glm_provider == "workers":
        glm_client, model_id = workers_client, WORKERS_MODEL_ID
    else:
        raise ValueError(f"unknown glm provider {glm_provider!r}; use one of {GLM_PROVIDERS}")
    if glm_client is not None:
        adapters.extend(
            [
                GLMAdapter(
                    glm_client, name="glm", model_id=model_id, provider=glm_provider
                ),
                GLMAdapter(
                    glm_client,
                    name="glm-logprobs",
                    model_id=model_id,
                    provider=glm_provider,
                    use_logprobs=True,
                ),
            ]
        )
    return {adapter.name: adapter for adapter in adapters}
