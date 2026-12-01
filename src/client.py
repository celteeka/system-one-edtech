"""Workers AI REST client.

One place for auth, timeouts, retries with backoff on 429/5xx, and
wall-clock latency plus usage recording. Credentials are passed in at
runtime and are never printed, logged, echoed or written to files.
"""

from __future__ import annotations

import json
import random
import time
from dataclasses import dataclass

import httpx

_API_URL = "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"
_RETRYABLE_STATUS = frozenset({429, *range(500, 600)})
_ERROR_BODY_LIMIT = 500  # characters kept in APIError messages


class BudgetExceeded(Exception):
    """A call would exceed the run's hard API-call budget."""


class APIError(Exception):
    """Non-retryable API failure. Never carries credentials."""

    def __init__(self, status_code: int, body: str) -> None:
        self.status_code = status_code
        self.body = body[:_ERROR_BODY_LIMIT]
        super().__init__(f"HTTP {status_code}: {self.body}")


@dataclass
class CallResult:
    raw: dict  # model output, unwrapped from the REST envelope
    latency_ms: float  # wall clock for the whole call, including retries
    usage: dict  # usage/billing fields exactly as returned (may be empty)
    attempts: int  # HTTP requests made, including retries


def _unwrap(raw: object) -> dict:
    """Strip the Cloudflare REST envelope {"result": ..., "success": ...}."""
    if isinstance(raw, dict) and "result" in raw and "success" in raw:
        result = raw["result"]
        return result if isinstance(result, dict) else {"value": result}
    return raw if isinstance(raw, dict) else {"value": raw}


class WorkersAIClient:
    """Minimal client for POST /accounts/{id}/ai/run/{model}."""

    def __init__(
        self,
        account_id: str,
        api_token: str,
        *,
        timeout_s: float = 120.0,
        max_retries: int = 3,
        max_calls: int | None = None,
    ) -> None:
        self._account_id = account_id
        self._max_retries = max_retries
        self._max_calls = max_calls
        self._calls_made = 0
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout_s, connect=10.0),
            headers={
                "Authorization": f"Bearer {api_token}",
                "Content-Type": "application/json",
            },
        )

    @property
    def calls_made(self) -> int:
        return self._calls_made

    def close(self) -> None:
        self._client.close()

    def _count_call(self) -> None:
        if self._max_calls is not None and self._calls_made >= self._max_calls:
            raise BudgetExceeded(f"API call budget of {self._max_calls} reached")
        self._calls_made += 1

    def run(self, model_id: str, payload: dict) -> CallResult:
        """Run one model call. Retries 429/5xx with backoff; counts every attempt."""
        url = _API_URL.format(account_id=self._account_id, model=model_id)
        start = time.perf_counter()
        attempts = 0
        for attempt in range(self._max_retries + 1):
            self._count_call()
            attempts += 1
            try:
                response = self._client.post(url, json=payload)
            except httpx.HTTPError as exc:
                # Transient transport failure (disconnect, timeout): retry like a 5xx.
                if attempt < self._max_retries:
                    time.sleep(min(8.0, 0.5 * 2**attempt) + random.uniform(0.0, 0.25))
                    continue
                raise APIError(0, f"transport error: {type(exc).__name__}") from exc
            if (
                response.status_code in _RETRYABLE_STATUS
                and attempt < self._max_retries
            ):
                time.sleep(min(8.0, 0.5 * 2**attempt) + random.uniform(0.0, 0.25))
                continue
            if response.status_code >= 400:
                raise APIError(response.status_code, response.text)
            raw = response.json()
            if isinstance(raw, dict) and "success" in raw and not raw.get("success"):
                raise APIError(
                    response.status_code, json.dumps(raw.get("errors") or [])
                )
            model_output = _unwrap(raw)
            usage = (
                model_output.get("usage") or {}
                if isinstance(model_output, dict)
                else {}
            )
            return CallResult(
                raw=model_output,
                latency_ms=(time.perf_counter() - start) * 1000.0,
                usage=usage,
                attempts=attempts,
            )
        raise APIError(0, "exhausted retries")  # pragma: no cover - unreachable
