"""Offline tests: pure functions, adapters and mocked HTTP clients.

No test here makes a real API call. Fireworks/Workers HTTP behavior is
exercised through httpx.MockTransport.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import httpx
import pytest

from src.client import (
    APIError,
    BudgetExceeded,
    CallBudget,
    CallResult,
    FireworksClient,
    WorkersAIClient,
)
from src.dataset import Item, load_items, tasks_for_item
from src.metrics import (
    accuracy,
    classification_metrics,
    expected_calibration_error,
    macro_f1,
    multiclass_brier,
    normalize_text,
    parse_failure_rate,
    percentile,
    values_match,
)
from src.models.clef import ClefAdapter
from src.models.glm import (
    FIREWORKS_MODEL_ID,
    WORKERS_MODEL_ID,
    GLMAdapter,
    label_probabilities_from_logprobs,
    parse_json_object,
)
from src.tasks import LABELS, ROUTE_PRECEDENCE

REPO_ROOT = Path(__file__).resolve().parent.parent


def make_item(**overrides) -> Item:
    data = dict(
        id="lesson-1",
        question_kind="lesson",
        bot_question="Where do you live?",
        expected_pattern="I live in <city>",
        learner_message="I live in San Mateo",
        gold_route="answered",
        gold_grade="correct",
        language="en",
        tags=("lesson",),
    )
    data.update(overrides)
    return Item(**data)


def make_row(model="m", task="route", gold="answered", pred=None, **extra) -> dict:
    row = {
        "model": model,
        "task": task,
        "gold": gold,
        "prediction": pred,
        "probabilities": None,
        "error": None,
        "latency_ms": 10.0,
        "tags": [],
    }
    row.update(extra)
    return row


class FakeClient:
    """Stands in for any client; captures payloads, returns canned output."""

    def __init__(self, raw: dict) -> None:
        self.raw = raw
        self.calls: list[tuple[str, dict]] = []

    def run(self, model_id: str, payload: dict) -> CallResult:
        self.calls.append((model_id, payload))
        return CallResult(
            raw=self.raw,
            latency_ms=12.5,
            total_latency_ms=12.5,
            usage={"input_tokens": 10, "output_tokens": 5},
            attempts=1,
        )


def chat_raw(content: str, model: str = "glm-test", logprobs: dict | None = None) -> dict:
    choice: dict = {"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}
    if logprobs is not None:
        choice["logprobs"] = logprobs
    return {
        "id": "resp-1",
        "model": model,
        "choices": [choice],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
    }


# --- dataset --------------------------------------------------------------


def test_tasks_for_item():
    survey = make_item(
        question_kind="survey", expected_pattern=None, gold_grade=None, gold_value="Ben"
    )
    lesson_graded = make_item()
    lesson_ungraded = make_item(gold_route="needs_help", gold_grade=None)
    assert tasks_for_item(survey) == ["route", "extract"]
    assert tasks_for_item(lesson_graded) == ["route", "grade"]
    assert tasks_for_item(lesson_ungraded) == ["route"]


def test_load_items_validates(tmp_path):
    path = tmp_path / "d.jsonl"
    path.write_text(
        json.dumps(
            {
                "id": "s1",
                "question_kind": "survey",
                "bot_question": "What's your name?",
                "learner_message": "Call me Ben",
                "gold_route": "answered",
                "language": "en",
                "gold_value": "Ben",
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-kind",
                "question_kind": "quiz",
                "bot_question": "?",
                "learner_message": "?",
                "gold_route": "answered",
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-language",
                "question_kind": "survey",
                "bot_question": "?",
                "learner_message": "?",
                "gold_route": "answered",
                "language": "fr",
                "gold_value": "x",
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-secondary",
                "question_kind": "survey",
                "bot_question": "?",
                "learner_message": "?",
                "gold_route": "answered",
                "language": "en",
                "secondary_route": "answered",
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-mixed-tag",
                "question_kind": "survey",
                "bot_question": "?",
                "learner_message": "?",
                "gold_route": "answered",
                "language": "en",
                "secondary_route": "confused",
                "gold_value": "Ben",
                "tags": ["clean"],
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-grade-null",
                "question_kind": "lesson",
                "bot_question": "Where do you live?",
                "expected_pattern": "I live in <city>",
                "learner_message": "I live in Lima",
                "gold_route": "answered",
                "language": "en",
                "gold_grade": None,
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "bad-grade-set",
                "question_kind": "lesson",
                "bot_question": "Where do you live?",
                "expected_pattern": "I live in <city>",
                "learner_message": "hace calor",
                "gold_route": "off_topic",
                "language": "es",
                "gold_grade": "correct",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="question_kind"):
        load_items(path)
    # point-by-point: each bad line is isolated
    lines = path.read_text().splitlines()
    for i, match in (
        (2, "language"),
        (3, "secondary_route must differ"),
        (4, "'mixed' tag"),
        (5, "gold_grade"),
        (6, "gold_grade"),
    ):
        bad = tmp_path / f"bad-{i}.jsonl"
        bad.write_text(lines[i] + "\n", encoding="utf-8")
        with pytest.raises(ValueError, match=match):
            load_items(bad)


def test_load_items_accepts_ungraded_lesson_and_mixed(tmp_path):
    path = tmp_path / "ok.jsonl"
    path.write_text(
        json.dumps(
            {
                "id": "mixed-1",
                "question_kind": "lesson",
                "bot_question": "Where do you live?",
                "expected_pattern": "I live in <city>",
                "learner_message": "I live in Lima pero no funciona la app",
                "language": "mixed",
                "gold_route": "needs_help",
                "secondary_route": "answered",
                "gold_grade": None,
                "tags": ["mixed"],
            }
        )
        + "\n",
        encoding="utf-8",
    )
    items = load_items(path)
    assert items[0].secondary_route == "answered"
    assert "mixed" in items[0].tags
    assert tasks_for_item(items[0]) == ["route"]


# --- metrics --------------------------------------------------------------


def test_accuracy_counts_none_predictions_as_wrong():
    assert accuracy(["a", "a", "b"], ["a", None, "b"]) == pytest.approx(2 / 3)


def test_macro_f1_perfect_and_partial():
    assert macro_f1(["a", "b"], ["a", "b"]) == pytest.approx(1.0)
    # only label 'a' predicted: f1(a)=2/3 (prec 0.5, rec 1.0), f1(b)=0
    assert macro_f1(["a", "b"], ["a", "a"]) == pytest.approx((2 / 3 + 0.0) / 2)


def test_brier_perfect_and_zero_probability():
    labels = ("a", "b")
    perfect = [{"a": 1.0, "b": 0.0}, {"a": 0.0, "b": 1.0}]
    assert multiclass_brier(["a", "b"], perfect, labels) == pytest.approx(0.0)
    confident_wrong = [{"a": 1.0, "b": 0.0}]
    assert multiclass_brier(["b"], confident_wrong, labels) == pytest.approx(2.0)
    assert multiclass_brier(["a"], [None], labels) is None


def test_ece_perfectly_calibrated():
    rows = [
        ("a", {"a": 0.8, "b": 0.2}),
        ("b", {"a": 0.8, "b": 0.2}),
    ]  # 80% confident, 50% correct -> |0.5-0.8| = 0.3
    assert expected_calibration_error(
        [g for g, _ in rows], [p for _, p in rows]
    ) == pytest.approx(0.3)


def test_percentile_interpolates():
    values = [10.0, 20.0, 30.0, 40.0]
    assert percentile(values, 0.5) == pytest.approx(25.0)
    assert percentile(values, 0.0) == 10.0
    assert percentile(values, 1.0) == 40.0


def test_parse_failure_rate():
    errors = [None, "parse_failure: no json", "invalid_label: 'x'", "api_error: boom"]
    assert parse_failure_rate(errors) == pytest.approx(0.5)


def test_normalize_text():
    assert normalize_text("  Ben. ") == "ben"
    assert normalize_text("IT'S 94402") == "it's 94402"
    assert normalize_text("a   b") == "a b"


def test_values_match_extraction_rules():
    assert values_match(None, None)            # correctly found no value
    assert not values_match(None, "Ben")       # missed a value
    assert not values_match("Ben", None)       # hallucinated a value
    assert values_match("BEN", "Ben")          # case-insensitive
    assert values_match("94 402", "94402")     # spaced zip vs canonical digits
    assert values_match("02134", "02134")      # leading zeros kept
    assert not values_match("nine four four zero two", "94402")  # words aren't digits
    assert not values_match("94402", "94403")


def test_classification_metrics_reports_mixed_accuracy():
    rows = [
        make_row(gold="answered", pred="answered", tags=["mixed"]),
        make_row(gold="needs_help", pred="answered", tags=["mixed"]),
        make_row(gold="answered", pred="answered"),
        make_row(gold="confused", pred="confused"),
    ]
    metrics = classification_metrics(rows, LABELS["route"])
    assert metrics["n"] == 4
    assert metrics["accuracy"] == pytest.approx(0.75)
    assert metrics["mixed_n"] == 2
    assert metrics["mixed_accuracy"] == pytest.approx(0.5)


# --- glm helpers ----------------------------------------------------------


def test_parse_json_object_tolerates_surrounding_prose():
    assert parse_json_object('Sure! {"label": "answered"}') == {"label": "answered"}
    assert parse_json_object('{"value": null}') == {"value": None}
    with pytest.raises(json.JSONDecodeError):
        parse_json_object("no braces at all")


def test_label_probabilities_from_logprobs():
    content = [
        {
            "token": "ans",
            "logprob": -0.1,
            "top_logprobs": [
                {"token": "account_request", "logprob": -0.05},
                {"token": "confused", "logprob": -3.0},
                {"token": "needs_help", "logprob": -5.0},
                {"token": "off_topic", "logprob": -6.0},
            ],
        }
    ]
    probs = label_probabilities_from_logprobs(content, LABELS["route"])
    assert probs is not None
    assert sum(probs.values()) == pytest.approx(1.0)
    assert probs["account_request"] > 0.9
    assert label_probabilities_from_logprobs([], LABELS["route"]) is None


# --- glm adapter (offline, fake client) ------------------------------------


def test_glm_route_json_object_and_reasoning_effort():
    client = FakeClient(chat_raw('{"label": "account_request"}'))
    adapter = GLMAdapter(client)
    result = adapter.route(make_item())
    model_id, payload = client.calls[0]
    assert model_id == FIREWORKS_MODEL_ID
    assert payload["response_format"] == {"type": "json_object"}
    assert payload["temperature"] == 0.0
    assert payload["reasoning_effort"] == "low"
    assert "account_request" in payload["messages"][1]["content"]
    assert result.prediction == "account_request"
    assert result.probabilities is None
    assert result.latency_ms == 12.5 and result.total_latency_ms == 12.5
    assert result.extras["reasoning_in"] is None  # fake response has no reasoning
    assert adapter.settings["reasoning_effort"] == "low"
    assert adapter.settings["provider"] == "fireworks"


def test_glm_records_where_reasoning_appeared():
    raw = chat_raw('{"label": "answered"}')
    raw["choices"][0]["message"]["reasoning_content"] = "thinking about the label..."
    adapter = GLMAdapter(FakeClient(raw))
    result = adapter.route(make_item())
    assert result.extras["reasoning_in"] == "reasoning_content"
    assert result.extras["reasoning_chars"] == len("thinking about the label...")

    raw_inline = chat_raw("<think> hmm </think>{\"label\": \"answered\"}")
    adapter2 = GLMAdapter(FakeClient(raw_inline))
    result2 = adapter2.route(make_item())
    assert result2.extras["reasoning_in"] == "content"


def test_glm_grade_and_extract():
    client = FakeClient(chat_raw('{"label": "correct"}'))
    adapter = GLMAdapter(client)
    result = adapter.grade(make_item())
    assert result.prediction == "correct"
    assert "I live in <city>" in client.calls[0][1]["messages"][1]["content"]

    client2 = FakeClient(chat_raw('{"value": "Ben"}'))
    adapter2 = GLMAdapter(client2)
    item = make_item(
        question_kind="survey", expected_pattern=None, gold_grade=None, gold_value="Ben",
        bot_question="What's your name?", learner_message="Call me Ben",
    )
    assert adapter2.extract(item).prediction == "Ben"


def test_glm_grade_requires_a_grade():
    adapter = GLMAdapter(FakeClient(chat_raw("{}")))
    with pytest.raises(ValueError, match="gold_grade"):
        adapter.grade(make_item(gold_route="needs_help", gold_grade=None))


def test_glm_parse_failures_are_recorded_not_retried():
    adapter = GLMAdapter(FakeClient(chat_raw("I will not use JSON, sorry")))
    result = adapter.route(make_item())
    assert result.prediction is None
    assert result.error.startswith("parse_failure")
    assert len(adapter.client.calls) == 1  # no silent retry

    adapter2 = GLMAdapter(FakeClient(chat_raw('{"label": "banana"}')))
    result2 = adapter2.route(make_item())
    assert result2.prediction is None
    assert result2.error.startswith("invalid_label")


def test_glm_logprobs_variant_bare_label_and_probabilities():
    logprobs = {
        "content": [
            {
                "token": "answered",
                "logprob": -0.02,
                "top_logprobs": [
                    {"token": "answered", "logprob": -0.02},
                    {"token": "confused", "logprob": -4.0},
                    {"token": "needs_help", "logprob": -5.0},
                    {"token": "off_topic", "logprob": -6.0},
                ],
            }
        ]
    }
    client = FakeClient(chat_raw("answered", logprobs=logprobs))
    adapter = GLMAdapter(client, name="glm-logprobs", use_logprobs=True)
    result = adapter.route(make_item())
    model_id, payload = client.calls[0]
    assert payload["logprobs"] is True
    assert payload["top_logprobs"] == 5
    assert "response_format" not in payload
    assert "label word only" in payload["messages"][0]["content"]
    assert result.prediction == "answered"
    assert result.probabilities is not None
    assert result.probabilities["answered"] > 0.95
    assert adapter.settings["logprobs"] is True
    assert adapter.settings["response_format"] is None


def test_glm_provider_is_pluggable():
    client = FakeClient(chat_raw('{"label": "answered"}', model=WORKERS_MODEL_ID))
    adapter = GLMAdapter(client, name="glm", model_id=WORKERS_MODEL_ID, provider="workers")
    result = adapter.route(make_item())
    assert client.calls[0][0] == WORKERS_MODEL_ID
    assert result.model_id == WORKERS_MODEL_ID
    assert adapter.settings["provider"] == "workers"


# --- clef adapter ---------------------------------------------------------


def _clef_raw() -> dict:
    return {
        "model": "clef-test",
        "answers": {
            "route": {
                "type": "choice",
                "choice": "answered",
                "probabilities": {"answered": 0.9, "confused": 0.1},
                "confidence": 0.9,
            },
            "grade": {
                "type": "choice",
                "choice": "correct",
                "probabilities": {"correct": 0.8},
                "confidence": 0.8,
            },
        },
        "usage": {"input_tokens": 10, "output_tokens": 5},
    }


def test_clef_default_is_separate_calls():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef", client)
    results = adapter.evaluate(make_item(), ["route", "grade"])
    assert len(client.calls) == 2  # one request per task
    assert [set(payload["questions"]) for _, payload in client.calls] == [{"route"}, {"grade"}]
    assert client.calls[0][0] == "@cf/cloudflare/clef"
    assert results["route"].prediction == "answered"
    assert results["route"].probabilities == {"answered": 0.9, "confused": 0.1}
    assert results["route"].extras["confidence"] == 0.9
    assert results["grade"].prediction == "correct"
    assert results["grade"].attempts == 1


def test_clef_bundled_variant_batches_into_one_call():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef-bundled", client, bundled=True)
    results = adapter.evaluate(make_item(), ["route", "grade"])
    assert len(client.calls) == 1
    model_id, payload = client.calls[0]
    assert model_id == "@cf/cloudflare/clef"  # -bundled suffix stripped for the model id
    assert payload["model"] == "clef"
    assert set(payload["questions"]) == {"route", "grade"}
    assert "account_request" in payload["questions"]["route"]["criteria"]
    assert set(results) == {"route", "grade"}
    assert results["grade"].usage == {"input_tokens": 10, "output_tokens": 5}


def test_clef_ungraded_lesson_items_only_get_route():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef-flash", client)
    item = make_item(gold_route="needs_help", gold_grade=None)
    # the runner's filter: tasks_for_item drops grade, adapter.tasks drops extract
    tasks = [t for t in tasks_for_item(item) if t in adapter.tasks]
    assert tasks == ["route"]
    results = adapter.evaluate(item, tasks)
    assert set(results) == {"route"}
    assert len(client.calls) == 1


# --- HTTP clients (mocked transports) --------------------------------------


def test_fireworks_client_success(monkeypatch):
    monkeypatch.setattr("src.client.time.sleep", lambda s: None)
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "id": "resp-1",
                "model": FIREWORKS_MODEL_ID,
                "choices": [{"message": {"content": "hi"}, "finish_reason": "stop"}],
                "usage": {
                    "prompt_tokens": 10,
                    "completion_tokens": 5,
                    "total_tokens": 15,
                    "completion_tokens_details": {"reasoning_tokens": 2},
                },
            },
        )

    client = FireworksClient(
        "test-key", transport=httpx.MockTransport(handler), max_retries=0
    )
    result = client.run(FIREWORKS_MODEL_ID, {"messages": []})
    assert str(seen[0].url) == "https://api.fireworks.ai/inference/v1/chat/completions"
    assert seen[0].headers["Authorization"].startswith("Bearer ")
    assert result.attempts == 1
    assert result.raw["model"] == FIREWORKS_MODEL_ID  # no envelope to unwrap
    assert result.usage["prompt_tokens"] == 10
    assert result.usage["completion_tokens_details"]["reasoning_tokens"] == 2
    assert 0.0 <= result.latency_ms <= result.total_latency_ms


def test_fireworks_client_retries_429_then_succeeds(monkeypatch):
    monkeypatch.setattr("src.client.time.sleep", lambda s: None)
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, json={"error": "rate limited"})
        return httpx.Response(200, json={"choices": [], "usage": {}})

    client = FireworksClient(
        "test-key", transport=httpx.MockTransport(handler), max_retries=2
    )
    result = client.run(FIREWORKS_MODEL_ID, {})
    assert calls["n"] == 2
    assert result.attempts == 2
    assert result.total_latency_ms >= result.latency_ms


def test_client_budget_is_shared_across_providers(monkeypatch):
    monkeypatch.setattr("src.client.time.sleep", lambda s: None)
    budget = CallBudget(3)

    def ok_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [], "usage": {}})

    workers = WorkersAIClient(
        "acct", "tok", budget=budget, transport=httpx.MockTransport(ok_handler), max_retries=0
    )
    fireworks = FireworksClient(
        "fw-key", budget=budget, transport=httpx.MockTransport(ok_handler), max_retries=0
    )
    workers.run("@cf/cloudflare/clef", {})
    fireworks.run(FIREWORKS_MODEL_ID, {})
    workers.run("@cf/cloudflare/clairic", {})
    assert budget.calls_made == 3
    with pytest.raises(BudgetExceeded):
        fireworks.run(FIREWORKS_MODEL_ID, {})
    assert budget.calls_made == 3  # refused attempts are not counted


def test_client_error_bodies_are_truncated_and_retry_exhaustion_raises(monkeypatch):
    monkeypatch.setattr("src.client.time.sleep", lambda s: None)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text="x" * 2000)

    client = FireworksClient(
        "test-key", transport=httpx.MockTransport(handler), max_retries=1
    )
    with pytest.raises(APIError) as excinfo:
        client.run(FIREWORKS_MODEL_ID, {})
    assert excinfo.value.status_code == 500
    assert len(excinfo.value.body) <= 500
    assert "Bearer" not in str(excinfo.value)  # no headers in errors


def test_workers_client_unwraps_envelope(monkeypatch):
    monkeypatch.setattr("src.client.time.sleep", lambda s: None)

    def ok(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "result": {"model": "clef", "answers": {}, "usage": {"input_tokens": 1}},
                "success": True,
                "errors": [],
            },
        )

    def failed(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"result": None, "success": False, "errors": [{"code": 123}]}
        )

    client = WorkersAIClient("acct", "tok", transport=httpx.MockTransport(ok), max_retries=0)
    result = client.run("@cf/cloudflare/clef", {})
    assert result.raw == {"model": "clef", "answers": {}, "usage": {"input_tokens": 1}}
    assert result.usage == {"input_tokens": 1}

    failing = WorkersAIClient("acct", "tok", transport=httpx.MockTransport(failed), max_retries=0)
    with pytest.raises(APIError, match="123"):
        failing.run("@cf/cloudflare/clef", {})


# --- dataset generator ----------------------------------------------------


def _load_generator():
    spec = importlib.util.spec_from_file_location(
        "make_dataset", REPO_ROOT / "scripts" / "make_dataset.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["make_dataset"] = module
    spec.loader.exec_module(module)
    return module


def test_make_dataset_is_deterministic_and_valid():
    gen = _load_generator()
    items_a = gen.generate(gen.SEED)
    items_b = gen.generate(gen.SEED)
    assert items_a == items_b
    gen.check(items_a)  # raises on any mix/precedence/tag violation

    different = gen.generate(gen.SEED + 1)
    assert different != items_a or gen.generate(gen.SEED + 1) == different


def test_make_dataset_language_and_value_rules():
    gen = _load_generator()
    items = gen.generate(gen.SEED)
    for item in items:
        assert item["language"] in ("en", "es", "mixed")
        if item["secondary_route"]:
            assert ROUTE_PRECEDENCE.index(item["gold_route"]) < ROUTE_PRECEDENCE.index(
                item["secondary_route"]
            )
        if item["question_kind"] == "survey" and item["gold_value"] is not None:
            assert isinstance(item["gold_value"], str)
