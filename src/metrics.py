"""CLI: metrics over a results folder.

Usage:
    uv run python -m src.metrics --results results/<run-id>

Prints tables and writes summary.json next to results.jsonl. Latency
percentiles use the successful attempt's latency (latency_ms); the
total-including-retries is kept per row as latency_total_ms.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

from src.tasks import EXTRACT, LABELS

_PUNCT = " .,;:!?¡¿\"'`"
_PARSE_ERROR_PREFIXES = ("parse_failure", "invalid_label", "invalid_value")


# --- pure helpers ---------------------------------------------------------


def normalize_text(value: object) -> str:
    """Casefold, NFKC, strip surrounding punctuation, collapse whitespace."""
    text = unicodedata.normalize("NFKC", str(value)).casefold().strip()
    text = text.strip(_PUNCT)
    return re.sub(r"\s+", " ", text)


def _digits(value: object) -> str:
    return re.sub(r"\D", "", str(value))


def values_match(prediction: str | None, gold: str | None) -> bool:
    """Normalized extraction match.

    None vs None is a match (the model correctly found no value). Digit-only
    golds (zip codes) also match when the digits agree, so "94 402" matches
    "94402"; the gold keeps leading zeros as a string.
    """
    if prediction is None and gold is None:
        return True
    if prediction is None or gold is None:
        return False
    if normalize_text(prediction) == normalize_text(gold):
        return True
    gold_digits = _digits(gold)
    return bool(gold_digits) and gold_digits == _digits(prediction)


def accuracy(golds: list[str], preds: list[str | None]) -> float:
    if not golds:
        return float("nan")
    hits = sum(1 for gold, pred in zip(golds, preds) if pred == gold)
    return hits / len(golds)


def macro_f1(golds: list[str], preds: list[str | None]) -> float:
    labels = sorted({g for g in golds if g is not None} | {p for p in preds if p is not None})
    if not labels:
        return float("nan")
    scores = []
    for label in labels:
        tp = sum(1 for g, p in zip(golds, preds) if p == label and g == label)
        fp = sum(1 for g, p in zip(golds, preds) if p == label and g != label)
        fn = sum(1 for g, p in zip(golds, preds) if p != label and g == label)
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        scores.append(
            2 * precision * recall / (precision + recall) if precision + recall else 0.0
        )
    return sum(scores) / len(scores)


def multiclass_brier(
    golds: list[str], prob_dicts: list[dict | None], labels: tuple[str, ...]
) -> float | None:
    rows = [(g, p) for g, p in zip(golds, prob_dicts) if p]
    if not rows:
        return None
    total = 0.0
    for gold, probs in rows:
        for label in labels:
            target = 1.0 if label == gold else 0.0
            total += (probs.get(label, 0.0) - target) ** 2
    return total / len(rows)


def expected_calibration_error(
    golds: list[str], prob_dicts: list[dict | None], bins: int = 10
) -> float | None:
    rows = [(g, p) for g, p in zip(golds, prob_dicts) if p]
    if not rows:
        return None
    counts = [0] * bins
    correct = [0] * bins
    confidence = [0.0] * bins
    for gold, probs in rows:
        pred = max(probs, key=probs.get)  # type: ignore[arg-type]
        conf = probs[pred]
        index = min(bins - 1, int(conf * bins))
        counts[index] += 1
        confidence[index] += conf
        correct[index] += 1 if pred == gold else 0
    ece = 0.0
    for i in range(bins):
        if counts[i]:
            ece += (counts[i] / len(rows)) * abs(
                correct[i] / counts[i] - confidence[i] / counts[i]
            )
    return ece


def percentile(values: list[float], q: float) -> float:
    if not values:
        return float("nan")
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = q * (len(ordered) - 1)
    low, high = math.floor(pos), math.ceil(pos)
    if low == high:
        return ordered[low]
    return ordered[low] + (ordered[high] - ordered[low]) * (pos - low)


def parse_failure_rate(errors: list[str | None]) -> float:
    if not errors:
        return float("nan")
    failures = sum(
        1 for error in errors if error and error.startswith(_PARSE_ERROR_PREFIXES)
    )
    return failures / len(errors)


def error_rate(errors: list[str | None]) -> float:
    if not errors:
        return float("nan")
    return sum(1 for error in errors if error) / len(errors)


# --- per-group metrics ----------------------------------------------------


def classification_metrics(rows: list[dict], labels: tuple[str, ...]) -> dict:
    golds = [row["gold"] for row in rows]
    preds = [row.get("prediction") for row in rows]
    probs = [row.get("probabilities") for row in rows]
    errors = [row.get("error") for row in rows]
    latencies = [row["latency_ms"] for row in rows if row.get("latency_ms") is not None]
    mixed_rows = [row for row in rows if "mixed" in (row.get("tags") or ())]
    return {
        "n": len(rows),
        "accuracy": accuracy(golds, preds),
        "macro_f1": macro_f1(golds, preds),
        "brier": multiclass_brier(golds, probs, labels),
        "ece_10_bins": expected_calibration_error(golds, probs),
        "n_with_probabilities": sum(1 for p in probs if p),
        "latency_p50_ms": percentile(latencies, 0.50),
        "latency_p95_ms": percentile(latencies, 0.95),
        "parse_failure_rate": parse_failure_rate(errors),
        "error_rate": error_rate(errors),
        "mixed_n": len(mixed_rows),
        "mixed_accuracy": (
            accuracy([row["gold"] for row in mixed_rows], [row.get("prediction") for row in mixed_rows])
            if mixed_rows
            else None
        ),
    }


def extraction_metrics(rows: list[dict]) -> dict:
    golds = [row["gold"] for row in rows]
    preds = [row.get("prediction") for row in rows]
    errors = [row.get("error") for row in rows]
    latencies = [row["latency_ms"] for row in rows if row.get("latency_ms") is not None]
    n = len(rows) or 1
    exact = sum(
        1
        for gold, pred in zip(golds, preds)
        if (pred is None and gold is None) or (pred is not None and gold is not None and str(pred) == str(gold))
    )
    normalized = sum(1 for gold, pred in zip(golds, preds) if values_match(pred, gold))
    return {
        "n": len(rows),
        "exact_match": exact / n,
        "normalized_match": normalized / n,
        "latency_p50_ms": percentile(latencies, 0.50),
        "latency_p95_ms": percentile(latencies, 0.95),
        "parse_failure_rate": parse_failure_rate(errors),
        "error_rate": error_rate(errors),
    }


# --- pipeline score -------------------------------------------------------


def _step_correct(row: dict) -> bool:
    """One step of the end-to-end pipeline is correct."""
    if row.get("error"):
        return False
    if row["task"] == EXTRACT:
        return values_match(row.get("prediction"), row["gold"])
    return row.get("prediction") == row["gold"]


def pipeline_metrics(rows: list[dict]) -> dict | None:
    """End-to-end score per model: route -> (if has_answer) extract/grade.

    A turn counts as correct only when every step the model ran for it is
    correct (route, has_answer, and extract/grade where the item has a
    non-null gold). Models without route rows (e.g. clairic) have no
    pipeline; returns None for them.
    """
    if not any(row["task"] == "route" for row in rows):
        return None
    by_item: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_item[row["item_id"]].append(row)
    total = 0
    correct = 0
    mixed_total = 0
    mixed_correct = 0
    for item_rows in by_item.values():
        turn_ok = all(_step_correct(row) for row in item_rows)
        total += 1
        correct += 1 if turn_ok else 0
        if any("mixed" in (row.get("tags") or ()) for row in item_rows):
            mixed_total += 1
            mixed_correct += 1 if turn_ok else 0
    return {
        "n_turns": total,
        "pipeline_accuracy": correct / total if total else float("nan"),
        "mixed_n_turns": mixed_total,
        "mixed_pipeline_accuracy": (
            mixed_correct / mixed_total if mixed_total else None
        ),
    }


# --- CLI ------------------------------------------------------------------


def _fmt(value: object, width: int = 8) -> str:
    if value is None:
        return "n/a".rjust(width)
    if isinstance(value, float):
        return "n/a".rjust(width) if math.isnan(value) else f"{value:.3f}".rjust(width)
    return str(value).rjust(width)


def _print_table(title: str, header: list[str], rows: list[list[object]]) -> None:
    print(f"\n{title}")
    print(
        "  ".join(
            column.ljust(13) if i == 0 else column.rjust(11)
            for i, column in enumerate(header)
        )
    )
    for row in rows:
        print(
            "  ".join(
                str(cell).ljust(13) if i == 0 else _fmt(cell, 11)
                for i, cell in enumerate(row)
            )
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="src.metrics", description=__doc__)
    parser.add_argument(
        "--results",
        default=None,
        help="results folder; default: newest folder under results/",
    )
    args = parser.parse_args(argv)

    if args.results:
        results_dir = Path(args.results)
    else:
        candidates = sorted(Path("results").glob("*/"), key=lambda p: p.stat().st_mtime)
        if not candidates:
            print("No results folders found under results/", file=sys.stderr)
            return 2
        results_dir = candidates[-1]

    rows_path = results_dir / "results.jsonl"
    manifest_path = results_dir / "manifest.json"
    if not rows_path.exists():
        print(f"No results.jsonl in {results_dir}", file=sys.stderr)
        return 2
    rows = [
        json.loads(line)
        for line in rows_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    manifest = (
        json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest_path.exists()
        else {}
    )

    groups: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for row in rows:
        groups[(row["model"], row["task"])].append(row)

    summary: dict = {
        "results_dir": str(results_dir),
        "run_id": manifest.get("run_id"),
        "date": manifest.get("date"),
        "git_commit": manifest.get("git_commit"),
        "calls_made": manifest.get("calls_made"),
        "stopped_early": manifest.get("stopped_early"),
        "metrics": {},
        "pipeline": {},
    }

    class_rows: list[list[object]] = []
    extract_rows: list[list[object]] = []
    pipeline_rows: list[list[object]] = []
    by_model: dict[str, list[dict]] = defaultdict(list)
    for (model, task), group in sorted(groups.items()):
        by_model[model].extend(group)
        if task == EXTRACT:
            metrics = extraction_metrics(group)
            extract_rows.append(
                [
                    model,
                    task,
                    metrics["n"],
                    metrics["exact_match"],
                    metrics["normalized_match"],
                    metrics["latency_p50_ms"],
                    metrics["latency_p95_ms"],
                    metrics["parse_failure_rate"],
                    metrics["error_rate"],
                ]
            )
        else:
            metrics = classification_metrics(group, LABELS.get(task, ()))
            class_rows.append(
                [
                    model,
                    task,
                    metrics["n"],
                    metrics["accuracy"],
                    metrics["macro_f1"],
                    metrics["mixed_n"],
                    metrics["mixed_accuracy"],
                    metrics["brier"],
                    metrics["ece_10_bins"],
                    metrics["latency_p50_ms"],
                    metrics["latency_p95_ms"],
                    metrics["parse_failure_rate"],
                    metrics["error_rate"],
                ]
            )
        summary["metrics"][f"{model}/{task}"] = metrics

    for model in sorted(by_model):
        pipeline = pipeline_metrics(by_model[model])
        if pipeline is None:
            continue
        pipeline_rows.append(
            [
                model,
                pipeline["n_turns"],
                pipeline["pipeline_accuracy"],
                pipeline["mixed_n_turns"],
                pipeline["mixed_pipeline_accuracy"],
            ]
        )
        summary["pipeline"][model] = pipeline

    _print_table(
        "Classification (route, grade)",
        [
            "model/task",
            "task",
            "n",
            "accuracy",
            "macro_f1",
            "mixed_n",
            "mixed_acc",
            "brier",
            "ece",
            "p50_ms",
            "p95_ms",
            "parse",
            "err",
        ],
        class_rows,
    )
    _print_table(
        "Extraction",
        [
            "model/task",
            "task",
            "n",
            "exact",
            "normalized",
            "p50_ms",
            "p95_ms",
            "parse",
            "err",
        ],
        extract_rows,
    )
    _print_table(
        "Pipeline (a turn is correct only if every step it ran is correct)",
        ["model", "n_turns", "accuracy", "mixed_n", "mixed_acc"],
        pipeline_rows,
    )
    if manifest.get("calls_made") is not None:
        print(f"\nAPI calls made: {manifest['calls_made']}")
    if manifest.get("stopped_early"):
        print("WARNING: this run stopped early at its --max-calls budget.")

    (results_dir / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Wrote {results_dir / 'summary.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
