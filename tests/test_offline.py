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
    DEFAULT_HYBRID_SPECS,
    accuracy,
    classification_metrics,
    expected_calibration_error,
    flip_rates,
    hybrid_rows,
    macro_f1,
    multiclass_brier,
    normalize_text,
    parse_failure_rate,
    parse_hybrid_spec,
    percentile,
    pipeline_metrics,
    rescore_rows,
    values_match,
)
from src.models.clairic import ClairicAdapter, normalize_zip_message
from src.models.clef import ClefAdapter
from src.models.glm import (
    FIREWORKS_MODEL_ID,
    WORKERS_MODEL_ID,
    GLMAdapter,
    label_probabilities_from_logprobs,
    parse_json_object,
)
from src.run import select_items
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
    previous_zip = make_item(
        question_kind="survey", expected_pattern=None, gold_grade=None, gold_value=None,
        gold_route="off_topic", learner_message="My name is Ben",
        tags=("previous_question",),
    )
    lesson_graded = make_item()
    lesson_mixed_graded = make_item(
        gold_route="needs_help", secondary_route="answered", gold_grade="correct",
        learner_message="I live in Lima but the audio isn't working", tags=("mixed",),
    )
    lesson_ungraded = make_item(gold_route="needs_help", gold_grade=None)
    assert tasks_for_item(survey) == ["route", "has_answer", "extract"]
    assert tasks_for_item(previous_zip) == ["route", "has_answer"]  # no gold value -> no extract
    assert tasks_for_item(lesson_graded) == ["route", "has_answer", "grade"]
    assert tasks_for_item(lesson_mixed_graded) == ["route", "has_answer", "grade"]
    assert tasks_for_item(lesson_ungraded) == ["route", "has_answer"]


def test_has_answer_gold_derivation():
    assert make_item().has_answer_gold == "yes"  # route answered
    assert (
        make_item(
            gold_route="needs_help", secondary_route="answered", gold_grade="correct",
            tags=("mixed",),
        ).has_answer_gold
        == "yes"  # secondary answered
    )
    assert make_item(gold_route="needs_help", gold_grade=None).has_answer_gold == "no"
    assert make_item(gold_route="off_topic", gold_grade=None).has_answer_gold == "no"
    # previous_question turns are off_topic now: no answer to THIS question
    previous = make_item(
        question_kind="survey", expected_pattern=None, gold_grade=None, gold_value=None,
        gold_route="off_topic", learner_message="My name is Ben",
        tags=("previous_question",),
    )
    assert previous.has_answer_gold == "no"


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


def test_load_items_accepts_graded_mixed_and_null_non_answers(tmp_path):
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
                "gold_grade": "correct",  # the answer inside is kept and graded
                "tags": ["mixed"],
            }
        )
        + "\n"
        + json.dumps(
            {
                "id": "pure-help",
                "question_kind": "lesson",
                "bot_question": "Where do you live?",
                "expected_pattern": "I live in <city>",
                "learner_message": "no funciona, ayuda",
                "language": "es",
                "gold_route": "needs_help",
                "gold_grade": None,
                "tags": [],
            }
        )
        + "\n",
        encoding="utf-8",
    )
    items = load_items(path)
    assert items[0].gold_grade == "correct"
    assert items[0].has_answer_gold == "yes"
    assert tasks_for_item(items[0]) == ["route", "has_answer", "grade"]
    assert items[1].gold_grade is None
    assert tasks_for_item(items[1]) == ["route", "has_answer"]

    # a mixed answered turn without a grade is now invalid (the answer is kept)
    bad = tmp_path / "bad-mixed.jsonl"
    row = json.loads(path.read_text().splitlines()[0])
    row["gold_grade"] = None
    bad.write_text(json.dumps(row) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="need a gold_grade"):
        load_items(bad)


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


def test_classification_metrics_per_label_recall():
    rows = [
        make_row(gold="answered", pred="answered"),
        make_row(gold="answered", pred="needs_help"),
        make_row(gold="needs_help", pred="needs_help"),
        make_row(gold="off_topic", pred="confused"),
        make_row(gold="answered", pred="answered", tags=["mixed"]),
        make_row(gold="needs_help", pred="answered", tags=["mixed"]),
    ]
    metrics = classification_metrics(rows, LABELS["route"])
    assert metrics["per_label"] == {
        "answered": {"n": 3, "correct": 2, "recall": pytest.approx(2 / 3)},
        "needs_help": {"n": 2, "correct": 1, "recall": pytest.approx(0.5)},
        "off_topic": {"n": 1, "correct": 0, "recall": pytest.approx(0.0)},
    }
    # a label that only ever appears as a (wrong) prediction is not a key
    assert "confused" not in metrics["per_label"]
    # per-label recall on the mixed subset mirrors mixed_accuracy
    assert metrics["mixed_per_label"] == {
        "answered": {"n": 1, "correct": 1, "recall": pytest.approx(1.0)},
        "needs_help": {"n": 1, "correct": 0, "recall": pytest.approx(0.0)},
    }
    # no mixed rows -> no mixed per-label block, matching mixed_accuracy=None
    plain = classification_metrics(rows[:4], LABELS["route"])
    assert plain["mixed_per_label"] is None
    assert plain["per_label"]["off_topic"]["correct"] == 0
    empty = classification_metrics([], LABELS["route"])
    assert empty["per_label"] == {}


def test_has_answer_metrics_with_noul_probabilities():
    rows = [
        make_row(task="has_answer", gold="yes", pred="yes", probabilities={"yes": 0.9, "no": 0.1}),
        make_row(task="has_answer", gold="no", pred="no", probabilities={"yes": 0.2, "no": 0.8}),
        make_row(task="has_answer", gold="yes", pred="no", probabilities={"yes": 0.6, "no": 0.4}),
    ]
    metrics = classification_metrics(rows, LABELS["has_answer"])
    assert metrics["accuracy"] == pytest.approx(2 / 3)
    assert metrics["n_with_probabilities"] == 3
    # brier over (yes, no): row1 0.01+0.01, row2 0.04+0.04, row3 0.16+0.16 -> 0.42/3
    assert metrics["brier"] == pytest.approx(0.42 / 3)


def test_pipeline_metrics_all_steps_must_be_correct():
    def row(item, task, gold, pred, **extra):
        return make_row(task=task, gold=gold, pred=pred, item_id=item, **extra)

    rows = [
        # turn-1: route + has_answer + extract, all correct
        row("t1", "route", "answered", "answered"),
        row("t1", "has_answer", "yes", "yes"),
        row("t1", "extract", "Ben", "Ben"),
        # turn-2: route correct, has_answer wrong -> turn wrong
        row("t2", "route", "needs_help", "needs_help", tags=["mixed"]),
        row("t2", "has_answer", "yes", "no", tags=["mixed"]),
        row("t2", "extract", "94402", "94402", tags=["mixed"]),
        # turn-3: route + has_answer only, both correct
        row("t3", "route", "off_topic", "off_topic"),
        row("t3", "has_answer", "no", "no"),
        # turn-4: extract normalized match still counts (spaced zip)
        row("t4", "route", "answered", "answered"),
        row("t4", "has_answer", "yes", "yes"),
        row("t4", "extract", "94402", "94 402"),
        # turn-5: an errored step sinks the turn
        row("t5", "route", "answered", "answered"),
        row("t5", "grade", "correct", None, error="parse_failure: no json"),
    ]
    pipeline = pipeline_metrics(rows)
    assert pipeline["n_turns"] == 5
    assert pipeline["pipeline_accuracy"] == pytest.approx(3 / 5)
    assert pipeline["mixed_n_turns"] == 1
    assert pipeline["mixed_pipeline_accuracy"] == pytest.approx(0.0)


def test_pipeline_metrics_requires_route_rows():
    assert pipeline_metrics([make_row(task="extract", gold="Ben", pred="Ben")]) is None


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


# --- rescore (re-derive gold from the current dataset) ---------------------


def _rescore_items() -> dict:
    """A tiny 'dataset' as Item objects: previous_question relabelled to
    off_topic between the recorded run and the current data."""
    return {
        "prev": make_item(
            id="prev",
            question_kind="survey", expected_pattern=None, gold_grade=None,
            gold_value=None, gold_route="off_topic",
            bot_question="What's your zip code?", learner_message="My name is Ben",
        ),
        "ok": make_item(id="ok"),
    }


def test_rescore_rows_relabels_and_drops():
    items = _rescore_items()
    rows = [
        # old run recorded 'prev' as answered; current gold is off_topic
        make_row(item_id="prev", task="route", gold="answered", pred="off_topic"),
        # old run graded a lesson answer that is now ungraded -> dropped
        make_row(item_id="prev", task="grade", gold="wrong_structure", pred="wrong_structure"),
        # extract row whose gold became null -> dropped
        make_row(item_id="prev", task="extract", gold="Ben", pred="Ben"),
        # unchanged row
        make_row(item_id="ok", task="route", gold="answered", pred="answered"),
        # item not in the dataset: kept as recorded
        make_row(item_id="ghost", task="route", gold="answered", pred="answered"),
    ]
    rescored, stats = rescore_rows(rows, items)
    by_key = {(r["item_id"], r["task"]): r for r in rescored}
    assert by_key[("prev", "route")]["gold"] == "off_topic"
    assert ("prev", "grade") not in by_key
    assert ("prev", "extract") not in by_key
    assert by_key[("ok", "route")]["gold"] == "answered"
    assert by_key[("ghost", "route")]["gold"] == "answered"
    assert stats["relabelled"] == 1
    assert stats["dropped"] == 2
    assert stats["unknown_items"] == 1
    assert stats["rows_out"] == 3


def test_rescore_rows_keeps_extract_when_gold_stays():
    items = {"s": make_item(
        id="s", question_kind="survey", expected_pattern=None, gold_grade=None,
        gold_value="94402", gold_route="answered",
        bot_question="What's your zip code?", learner_message="It's 94402",
    )}
    rows = [make_row(item_id="s", task="extract", gold="94402", pred="94402")]
    rescored, stats = rescore_rows(rows, items)
    assert stats["dropped"] == 0 and stats["relabelled"] == 0
    assert rescored[0]["gold"] == "94402"


# --- hybrid pipeline -------------------------------------------------------


def test_parse_hybrid_spec():
    spec = parse_hybrid_spec("route=clef,has_answer=clef,grade=glm,extract=clairic")
    assert spec == {"route": "clef", "has_answer": "clef", "grade": "glm", "extract": "clairic"}
    with pytest.raises(ValueError, match="task=model"):
        parse_hybrid_spec("route clef")
    with pytest.raises(ValueError, match="empty"):
        parse_hybrid_spec("  ")


def _hybrid_fixture_rows() -> list[dict]:
    # clef: route + has_answer + grade; glm: route + grade + extract; clairic: extract
    return [
        make_row(model="clef", item_id="t1", task="route", gold="answered", pred="answered"),
        make_row(model="clef", item_id="t1", task="has_answer", gold="yes", pred="yes"),
        make_row(model="clef", item_id="t1", task="grade", gold="correct", pred="wrong_structure"),
        make_row(model="glm", item_id="t1", task="route", gold="answered", pred="answered"),
        make_row(model="glm", item_id="t1", task="has_answer", gold="yes", pred="yes"),
        make_row(model="glm", item_id="t1", task="grade", gold="correct", pred="correct"),
        make_row(model="clairic", item_id="t1", task="extract", gold="Ben", pred="Ben"),
        # t2: survey item, extract needed
        make_row(model="clef", item_id="t2", task="route", gold="answered", pred="answered"),
        make_row(model="clef", item_id="t2", task="has_answer", gold="yes", pred="yes"),
        make_row(model="glm", item_id="t2", task="extract", gold="94402", pred="94402"),
        make_row(model="clairic", item_id="t2", task="extract", gold="94402", pred="94 402"),
    ]


def test_hybrid_pipeline_uses_named_models_per_step():
    rows = _hybrid_fixture_rows()
    spec = {"route": "clef", "has_answer": "clef", "grade": "glm", "extract": "clairic"}
    virtual = hybrid_rows(rows, spec, "hybrid-x")
    chosen = {(r["item_id"], r["task"]): r for r in virtual}
    # grade comes from glm (correct), not clef (wrong)
    assert chosen[("t1", "grade")]["source_model"] == "glm"
    assert chosen[("t1", "grade")]["model"] == "hybrid-x"
    assert chosen[("t1", "grade")]["prediction"] == "correct"
    # extract comes from clairic: normalized match "94 402" == "94402"
    assert chosen[("t2", "extract")]["source_model"] == "clairic"
    pipeline = pipeline_metrics(virtual)
    assert pipeline["n_turns"] == 2
    assert pipeline["pipeline_accuracy"] == pytest.approx(1.0)


def test_hybrid_pipeline_penalizes_missing_steps():
    rows = _hybrid_fixture_rows()
    # t1 has extract rows (from clairic) but the spec names glm, which never
    # ran extract on t1 -> synthetic incorrect step sinks the turn
    spec = {"route": "clef", "has_answer": "clef", "grade": "glm", "extract": "glm"}
    virtual = hybrid_rows(rows, spec, "hybrid-y")
    synthetic = [r for r in virtual if r["item_id"] == "t1" and r["task"] == "extract"]
    assert len(synthetic) == 1
    assert synthetic[0]["source_model"] == "glm"
    assert synthetic[0]["error"].startswith("hybrid:")
    assert synthetic[0]["prediction"] is None
    pipeline = pipeline_metrics(virtual)
    # t1 fails (missing extract step); t2's extract comes from glm and is correct
    assert pipeline["n_turns"] == 2
    assert pipeline["pipeline_accuracy"] == pytest.approx(0.5)

    # a spec that leaves needed steps unnamed, and names models that did not
    # run the route on t2: every turn fails
    spec_bad = {"route": "glm", "has_answer": "glm", "extract": "clef"}
    virtual_bad = hybrid_rows(rows, spec_bad, "hybrid-bad")
    pipeline_bad = pipeline_metrics(virtual_bad)
    assert pipeline_bad["pipeline_accuracy"] == pytest.approx(0.0)


def test_default_hybrid_specs_parse():
    for _name, spec_text in DEFAULT_HYBRID_SPECS:
        parsed = parse_hybrid_spec(spec_text)
        assert "route" in parsed and "grade" in parsed


# --- flip rates (bundled vs separate) ---------------------------------------


def test_flip_rates_between_bundled_and_separate():
    rows = [
        make_row(model="clef", item_id="i1", task="route", gold="answered", pred="answered"),
        make_row(model="clef", item_id="i2", task="route", gold="answered", pred="answered"),
        make_row(model="clef-bundled", item_id="i1", task="route", gold="answered", pred="answered"),
        make_row(model="clef-bundled", item_id="i2", task="route", gold="answered", pred="confused"),
        # a task only one variant ran is not compared
        make_row(model="clef", item_id="i1", task="grade", gold="correct", pred="correct"),
    ]
    flips = flip_rates(rows)
    assert flips == [
        {"base": "clef", "bundled": "clef-bundled", "task": "route", "n": 2, "flip_rate": pytest.approx(0.5)}
    ]
    assert flip_rates([make_row(model="glm")]) == []


# --- clairic-norm side-test variants ---------------------------------------


def test_normalize_zip_message():
    # spaced and dashed digit groups collapse
    assert normalize_zip_message("94 402") == "94402"
    assert normalize_zip_message("021 34") == "02134"
    assert normalize_zip_message("94  402") == "94402"
    assert normalize_zip_message("944-02") == "94402"
    # English spelled digits, mixed case, "oh" as zero
    assert normalize_zip_message("nine four four zero two") == "94402"
    assert normalize_zip_message("seven eight seven oh one") == "78701"
    assert normalize_zip_message("Nine Four Four Zero Two") == "94402"
    # Spanish spelled digits
    assert normalize_zip_message("nueve cuatro cero dos uno") == "94021"
    # digits inside a sentence: only the digit-group separators collapse
    assert normalize_zip_message("my zip is 94 402 i think") == "my zip is 94402 i think"
    # words containing digit words are untouched
    assert normalize_zip_message("someone won once") == "someone won once"
    # names and non-zip text unchanged
    assert normalize_zip_message("Call me Ben") == "Call me Ben"
    assert normalize_zip_message("It's 94402") == "It's 94402"


def _clairic_raw(value: str) -> dict:
    return {
        "model": "clairic-27b",
        "answers": {"value": {"type": "text", "value": value, "confidence": 0.9}},
        "truncated": False,
        "usage": {"input_tokens": 20, "output_tokens": 4},
    }


def _zip_item(**overrides) -> Item:
    data = dict(
        id="z1",
        question_kind="survey",
        bot_question="What's your zip code?",
        learner_message="It's 94 402",
        gold_route="answered",
        gold_value="94402",
        language="en",
        tags=("zip",),
    )
    data.update(overrides)
    return Item(**data)


def test_clairic_norm_preprocesses_only_zip_questions():
    client = FakeClient(_clairic_raw("94402"))
    adapter = ClairicAdapter("clairic-norm", client, normalize_zip=True)
    result = adapter.extract(_zip_item())
    model_id, payload = client.calls[0]
    assert model_id == "@cf/cloudflare/clairic"  # -norm suffix stripped
    assert payload["state"] == "It's 94402"  # "94 402" collapsed
    assert result.prediction == "94402"
    assert result.extras["preprocessed_message"] == "It's 94402"
    assert adapter.settings["normalize_zip"] is True

    # spelled digits are mapped too
    spoken = FakeClient(_clairic_raw("94402"))
    ClairicAdapter("clairic-flash-norm", spoken, normalize_zip=True).extract(
        _zip_item(learner_message="nine four four zero two")
    )
    assert spoken.calls[0][1]["state"] == "94402"

    # name questions are untouched, and no preprocessed extra is recorded
    name_client = FakeClient(_clairic_raw("Ben"))
    name_adapter = ClairicAdapter("clairic-norm", name_client, normalize_zip=True)
    name_item = make_item(
        question_kind="survey", expected_pattern=None, gold_grade=None, gold_value="Ben",
        bot_question="What's your name?", learner_message="Call me Ben",
    )
    name_result = name_adapter.extract(name_item)
    assert name_client.calls[0][1]["state"] == "Call me Ben"
    assert "preprocessed_message" not in name_result.extras

    # the base variant does not preprocess zip questions
    base_client = FakeClient(_clairic_raw("94 402"))
    ClairicAdapter("clairic", base_client).extract(_zip_item())
    assert base_client.calls[0][1]["state"] == "It's 94 402"


# --- runner subset selection -----------------------------------------------


def test_select_items_by_ids():
    items = [
        make_item(id=f"i{n}", gold_route="answered" if n % 2 else "off_topic")
        for n in range(6)
    ]
    selected = select_items(items, ids=["i3", "i1"])
    assert [item.id for item in selected] == ["i1", "i3"]  # dataset order
    with pytest.raises(ValueError, match="unknown item ids"):
        select_items(items, ids=["i1", "nope"])


def test_select_items_stratified_sample():
    items = [
        make_item(id=f"a{n:02d}", gold_route="answered") for n in range(167)
    ] + [make_item(id=f"o{n:02d}", gold_route="off_topic") for n in range(43)] + [
        make_item(id=f"c{n:02d}", gold_route="confused") for n in range(30)
    ]
    sampled = select_items(items, sample_n=60, seed=7)
    assert len(sampled) == 60
    assert len({item.id for item in sampled}) == 60
    # deterministic
    assert [item.id for item in select_items(items, sample_n=60, seed=7)] == [
        item.id for item in sampled
    ]
    # stratified proportions mirror the dataset (largest-remainder allocation):
    # floors are 41/10/7 (sum 58); the two .75 remainders go to answered and off_topic
    from collections import Counter

    routes = Counter(item.gold_route for item in sampled)
    assert routes["answered"] == 42
    assert routes["off_topic"] == 11
    assert routes["confused"] == 7
    with pytest.raises(ValueError, match="exceeds"):
        select_items(items, sample_n=241)
    with pytest.raises(ValueError, match="not both"):
        select_items(items, ids=["a01"], sample_n=5)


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


def test_glm_has_answer_prompt():
    client = FakeClient(chat_raw('{"label": "yes"}'))
    adapter = GLMAdapter(client)
    item = make_item(
        gold_route="needs_help", secondary_route="answered", gold_grade="correct",
        learner_message="I live in Lima but the audio isn't working", tags=("mixed",),
    )
    result = adapter.has_answer(item)
    _, payload = client.calls[0]
    user = payload["messages"][1]["content"]
    assert "does not count" in user  # answers to earlier questions don't count
    assert item.learner_message in user
    assert result.task == "has_answer"
    assert result.prediction == "yes"

    client_no = FakeClient(chat_raw('{"label": "no"}'))
    result_no = GLMAdapter(client_no).has_answer(make_item(gold_route="off_topic", gold_grade=None))
    assert result_no.prediction == "no"


def test_glm_logprobs_has_answer_bare_word():
    logprobs = {
        "content": [
            {"token": "</think>", "logprob": -0.002, "top_logprobs": [
                {"token": "</think>", "logprob": -0.002},
                {"token": "yes", "logprob": -7.0},
            ]},
            {"token": "yes", "logprob": -0.0, "top_logprobs": [
                {"token": "yes", "logprob": -0.0},
                {"token": "no", "logprob": -9.0},
            ]},
        ]
    }
    client = FakeClient(chat_raw("yes", logprobs=logprobs))
    adapter = GLMAdapter(client, name="glm-logprobs", use_logprobs=True)
    result = adapter.has_answer(make_item())
    assert result.prediction == "yes"
    assert result.probabilities is not None
    assert result.probabilities["yes"] > 0.99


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
            "has_answer": {"type": "noul", "noul": 0.97},
        },
        "usage": {"input_tokens": 10, "output_tokens": 5},
    }


def test_clef_has_answer_is_its_own_noul_call():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef", client)
    result = adapter.has_answer(make_item())
    assert len(client.calls) == 1
    _, payload = client.calls[0]
    question = payload["questions"]["has_answer"]
    assert question["type"] == "noul"
    assert question["criteria"]["true"]
    assert result.task == "has_answer"
    assert result.prediction == "yes"
    assert result.probabilities == {"yes": pytest.approx(0.97), "no": pytest.approx(0.03)}
    assert result.extras["p_yes"] == 0.97

    low = FakeClient(
        {
            "model": "clef-test",
            "answers": {"has_answer": {"type": "noul", "noul": 0.2}},
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
    )
    result_low = ClefAdapter("clef", low).has_answer(make_item())
    assert result_low.prediction == "no"
    assert result_low.probabilities == {"yes": pytest.approx(0.2), "no": pytest.approx(0.8)}


def test_clef_evaluate_runs_has_answer_alongside_separate_calls():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef", client)
    results = adapter.evaluate(make_item(), ["route", "has_answer", "grade"])
    assert set(results) == {"route", "has_answer", "grade"}
    assert len(client.calls) == 3  # every task in its own request
    assert results["has_answer"].prediction == "yes"


def test_clef_bundled_keeps_has_answer_separate():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef-bundled", client, bundled=True)
    results = adapter.evaluate(make_item(), ["route", "has_answer", "grade"])
    assert set(results) == {"route", "has_answer", "grade"}
    assert len(client.calls) == 2  # route+grade batched, has_answer on its own
    batched = client.calls[0][1]["questions"]
    assert set(batched) == {"route", "grade"}
    assert client.calls[1][1]["questions"]["has_answer"]["type"] == "noul"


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


def test_clef_ungraded_lesson_items_get_route_and_has_answer():
    client = FakeClient(_clef_raw())
    adapter = ClefAdapter("clef-flash", client)
    item = make_item(gold_route="needs_help", gold_grade=None)
    # the runner's filter: tasks_for_item drops grade, adapter.tasks drops extract
    tasks = [t for t in tasks_for_item(item) if t in adapter.tasks]
    assert tasks == ["route", "has_answer"]
    results = adapter.evaluate(item, tasks)
    assert set(results) == {"route", "has_answer"}
    assert len(client.calls) == 2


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


def test_make_dataset_seb_labeling_decisions():
    gen = _load_generator()
    items = gen.generate(gen.SEED)

    # ALL CAPS with intact structure is correct (not small_error); the
    # caps_nopunct item with broken structure ("i live san mateo") stays wrong_structure
    caps = [i for i in items if i["id"].startswith("lesson-correct-caps")]
    assert len(caps) == 7 and all(i["gold_grade"] == "correct" for i in caps)

    # answers inside help/account turns are kept: mixed lesson turns whose
    # secondary route is answered carry a grade
    kept = [
        i
        for i in items
        if i["question_kind"] == "lesson" and i["secondary_route"] == "answered"
        and i["gold_route"] in ("needs_help", "account_request")
    ]
    assert len(kept) == 20 and all(i["gold_grade"] for i in kept)

    # has_answer gold: yes iff answered is route or secondary
    yes = sum(
        1
        for i in items
        if i["gold_route"] == "answered" or i["secondary_route"] == "answered"
    )
    assert yes == 207  # 220 before the brief-4 previous_question relabel

    # previous_question turns are off_topic with no value, grade or answer
    previous = [i for i in items if "previous_question" in i["tags"]]
    assert len(previous) == 13
    assert all(i["gold_route"] == "off_topic" for i in previous)
    assert all(i["gold_value"] is None and i["gold_grade"] is None for i in previous)

    # filler turns stay off_topic
    filler = [i for i in items if "filler" in i["tags"]]
    assert filler and all(i["gold_route"] == "off_topic" for i in filler)
