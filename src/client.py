"""HTTP clients for the model APIs.

One place for auth, timeouts, retries with backoff on 429/5xx and transport
errors, latency recording and usage extraction. Credentials are passed in at
runtime and are never printed, logged, echoed or written to files.

Two concrete clients:
- WorkersAIClient: Cloudflare Workers AI REST API (per-model URL, responses
  wrapped in a {"result", "success", "errors"} envelope).
- FireworksClient: Fireworks OpenAI-compatible chat completions (fixed URL,
  model in the payload, plain response body).

Both share a CallBudget so --max-calls caps the total across providers.
"""

from __future__ import annotations

import json
import random
import time
from dataclasses import dataclass

import httpx

_WORKERS_URL = "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"
_FIREWORKS_URL = "https://api.fireworks.ai/inference/v1/chat/completions"
_RETRYABLE_STATUS = frozenset({429, *range(500, 600)})
_ERROR_BODY_LIMIT = 500  # characters kept in APIError messages


class BudgetExceeded(Exception):
    """A call would exceed the run's hard API-call budget."""


class APIError(Exception):
    """Non-retryable API failure. Never carries credentials or headers."""

    def __init__(self, status_code: int, body: str) -> None:
        self.status_code = status_code
        self.body = body[:_ERROR_BODY_LIMIT]
        super().__init__(f"HTTP {status_code}: {self.body}")


@dataclass
class CallResult:
    raw: dict  # model output, provider-specific envelope already unwrapped
    latency_ms: float  # wall clock of the successful attempt only
    total_latency_ms: float  # wall clock of the whole call, including retries/backoff
    usage: dict  # usage/billing fields exactly as returned (may be empty)
    attempts: int  # HTTP requests made, including retries


class CallBudget:
    """Counts HTTP attempts across every client that shares it."""

    def __init__(self, limit: int | None = None) -> None:
        self.limit = limit
        self.spent = 0

    @property
    def calls_made(self) -> int:
        return self.spent

    def count(self) -> None:
        if self.limit is not None and self.spent >= self.limit:
            raise BudgetExceeded(f"API call budget of {self.limit} reached")
        self.spent += 1


class _BaseClient:
    """Shared retry/latency/budget plumbing for synchronous HTTP model APIs."""

    def __init__(
        self,
        *,
        timeout_s: float = 120.0,
        max_retries: int = 3,
        budget: CallBudget | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._max_retries = max_retries
        self._budget = budget or CallBudget()
        headers = self._auth_headers()
        self._http = httpx.Client(
            timeout=httpx.Timeout(timeout_s, connect=10.0),
            headers=headers,
            transport=transport,
        )

    # provider hooks ------------------------------------------------------

    def _auth_headers(self) -> dict[str, str]:
        raise NotImplementedError

    def _endpoint(self, model_id: str) -> str:
        raise NotImplementedError

    def _unwrap(self, raw: object, status_code: int) -> dict:
        return raw if isinstance(raw, dict) else {"value": raw}

    # shared behavior -----------------------------------------------------

    @property
    def calls_made(self) -> int:
        return self._budget.calls_made

    def close(self) -> None:
        self._http.close()

    def run(self, model_id: str, payload: dict) -> CallResult:
        """Run one model call. Retries 429/5xx and transport errors with
        backoff; every attempt counts against the budget."""
        url = self._endpoint(model_id)
        start = time.perf_counter()
        attempts = 0
        for attempt in range(self._max_retries + 1):
            self._budget.count()
            attempts += 1
            attempt_start = time.perf_counter()
            try:
                response = self._http.post(url, json=payload)
            except httpx.HTTPError as exc:
                if attempt < self._max_retries:
                    self._sleep_backoff(attempt)
                    continue
                raise APIError(0, f"transport error: {type(exc).__name__}") from exc
            if (
                response.status_code in _RETRYABLE_STATUS
                and attempt < self._max_retries
            ):
                self._sleep_backoff(attempt)
                continue
            if response.status_code >= 400:
                raise APIError(response.status_code, response.text)
            raw = self._unwrap(response.json(), response.status_code)
            latency_ms = (time.perf_counter() - attempt_start) * 1000.0
            total_ms = (time.perf_counter() - start) * 1000.0
            usage = raw.get("usage") or {} if isinstance(raw, dict) else {}
            return CallResult(
                raw=raw,
                latency_ms=latency_ms,
                total_latency_ms=total_ms,
                usage=usage,
                attempts=attempts,
            )
        raise APIError(0, "exhausted retries")  # pragma: no cover - unreachable

    def _sleep_backoff(self, attempt: int) -> None:
        time.sleep(min(8.0, 0.5 * 2**attempt) + random.uniform(0.0, 0.25))


class WorkersAIClient(_BaseClient):
    """Client for POST /accounts/{id}/ai/run/{model} on Cloudflare."""

    def __init__(
        self,
        account_id: str,
        api_token: str,
        *,
        timeout_s: float = 120.0,
        max_retries: int = 3,
        max_calls: int | None = None,
        budget: CallBudget | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._account_id = account_id
        self._token = api_token
        if budget is None and max_calls is not None:
            budget = CallBudget(max_calls)
        super().__init__(
            timeout_s=timeout_s,
            max_retries=max_retries,
            budget=budget,
            transport=transport,
        )

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._token}",
            "Content-Type": "application/json",
        }

    def _endpoint(self, model_id: str) -> str:
        return _WORKERS_URL.format(account_id=self._account_id, model=model_id)

    def _unwrap(self, raw: object, status_code: int) -> dict:
        # Strip the Cloudflare REST envelope {"result": ..., "success": ...}.
        if isinstance(raw, dict) and "result" in raw and "success" in raw:
            if not raw.get("success"):
                raise APIError(
                    status_code, json.dumps(raw.get("errors") or [])
                )
            result = raw["result"]
            return result if isinstance(result, dict) else {"value": result}
        return raw if isinstance(raw, dict) else {"value": raw}


class FireworksClient(_BaseClient):
    """Client for Fireworks' OpenAI-compatible chat completions endpoint."""

    def __init__(
        self,
        api_key: str,
        *,
        timeout_s: float = 120.0,
        max_retries: int = 3,
        max_calls: int | None = None,
        budget: CallBudget | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._api_key = api_key
        if budget is None and max_calls is not None:
            budget = CallBudget(max_calls)
        super().__init__(
            timeout_s=timeout_s,
            max_retries=max_retries,
            budget=budget,
            transport=transport,
        )

    def _auth_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

    def _endpoint(self, model_id: str) -> str:
        return _FIREWORKS_URL
