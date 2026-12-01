"""Offline tests: pure functions and adapter plumbing, no API calls."""

from __future__ import annotations

import json
import math

import pytest

from src.client import CallResult
from src.dataset import Item, load_items, tasks_for_item
from src.metrics import (
    accuracy,
    expected_calibration_error,
    macro_f1,
    multiclass_brier,
    normalize_text,
    parse_failure_rate,
    percentile,
)
from src.models.clef import ClefAdapter
from src.models.glm import label_probabilities_from_logprobs, parse_json_object
from src.tasks import LABELS


def make_item(**overrides) -> Item:
    data = dict(
        id="lesson-1",
        question_kind="lesson",
        bot_question="Where do you live?",
        expected_pattern="I live in <city>",
        learner_message="I live in San Mateo",
        gold_route="answered",
        gold_grade="correct",
        tags=("lesson",),
    )
    data.update(overrides)
    return Item(**data)


class FakeClient:
    def __init__(self, raw: dict) -> None:
        self.raw = raw
        self.calls: list[tuple[str, dict]] = []

    def run(self, model_id: str, payload: dict) -> CallResult:
        self.calls.append((model_id, payload))
        return CallResult(
            raw=self.raw,
            latency_ms=12.5,
            usage={"input_tokens": 10, "output_tokens": 5},
            attempts=1,
        )


# --- dataset --------------------------------------------------------------


def test_tasks_for_item():
    survey = make_item(question_kind="survey", gold_value="Ben", gold_grade=None, expected_pattern=None)
    lesson = make_item()
    assert tasks_for_item(survey) == ["route", "extract"]
    assert tasks_for_item(lesson) == ["route", "grade"]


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
                "gold_value": "Ben",
            }
        )
        + "\n\n"
        + json.dumps(
            {
                "id": "bad",
                "question_kind": "quiz",
                "bot_question": "?",
                "learner_message": "?",
                "gold_route": "answered",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="question_kind"):
        load_items(path)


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
    assert expected_calibration_error([g for g, _ in rows], [p for _, p in rows]) == pytest.approx(0.3)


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
                {"token": "answered", "logprob": -0.05},
                {"token": "confused", "logprob": -3.0},
                {"token": "needs_help", "logprob": -5.0},
                {"token": "off_topic", "logprob": -6.0},
            ],
        }
    ]
    probs = label_probabilities_from_logprobs(content, LABELS["route"])
    assert probs is not None
    assert sum(probs.values()) == pytest.approx(1.0)
    assert probs["answered"] > 0.9
    assert label_probabilities_from_logprobs([], LABELS["route"]) is None


# --- clef batching --------------------------------------------------------


def test_clef_batches_route_and_grade_into_one_call():
    raw = {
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
    client = FakeClient(raw)
    adapter = ClefAdapter("clef", client)
    results = adapter.evaluate(make_item(), ["route", "grade"])

    assert len(client.calls) == 1  # batched
    model_id, payload = client.calls[0]
    assert model_id == "@cf/cloudflare/clef"
    assert set(payload["questions"]) == {"route", "grade"}
    assert payload["model"] == "clef"

    assert set(results) == {"route", "grade"}
    assert results["route"].prediction == "answered"
    assert results["route"].probabilities == {"answered": 0.9, "confused": 0.1}
    assert results["route"].extras["confidence"] == 0.9
    assert results["grade"].prediction == "correct"
    assert results["grade"].latency_ms == 12.5
    assert results["grade"].usage == {"input_tokens": 10, "output_tokens": 5}


def test_clef_route_only_for_survey_item():
    raw = {
        "model": "clef-test",
        "answers": {"route": {"type": "choice", "choice": "answered", "probabilities": {"answered": 1.0}, "confidence": 1.0}},
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }
    client = FakeClient(raw)
    adapter = ClefAdapter("clef-flash", client)
    item = make_item(question_kind="survey", expected_pattern=None, gold_grade=None, gold_value="Ben")
    results = adapter.evaluate(item, ["route"])
    assert len(client.calls) == 1
    assert "grade" not in client.calls[0][1]["questions"]
    assert results["route"].model == "clef-flash"
    assert results["route"].model_id == "@cf/cloudflare/clef-flash"
    assert not math.isnan(results["route"].latency_ms)
