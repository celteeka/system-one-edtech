"""CLI: metrics over a results folder.

Usage:
    uv run python -m src.metrics --results results/<run-id>
    uv run python -m src.metrics --results results/<run-id> --data data/core.jsonl
    uv run python -m src.metrics --results results/<run-id> \
        --hybrid route=clef,has_answer=clef,grade=glm,extract=clairic

With --data, gold labels are re-derived from the current dataset (route,
has_answer, value, grade) and extract/grade rows whose gold became null are
dropped — rescoring an old run without new API calls. Without --data, the
recorded gold is used as-is.

--hybrid (repeatable) scores a virtual pipeline built from the named models'
rows per step, e.g. route=clef,has_answer=clef,grade=glm,extract=clairic.
Two default hybrids are printed when none is given. Latency percentiles use
the successful attempt's latency (latency_ms); the total-including-retries
is kept per row as latency_total_ms.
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

from src.dataset import Item, load_items
from src.tasks import EXTRACT, LABELS

_PUNCT = " .,;:!?¡¿\"'`"
_PARSE_ERROR_PREFIXES = ("parse_failure", "invalid_label", "invalid_value")

# (display name, spec) hybrids printed when --hybrid is not given
DEFAULT_HYBRID_SPECS: list[tuple[str, str]] = [
    ("clef+glm-grade", "route=clef,has_answer=clef,grade=glm,extract=clairic"),
    ("clef+glm-grade+glm-extract", "route=clef,has_answer=clef,grade=glm,extract=glm"),
]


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


def per_label_recall(golds: list[str], preds: list[str | None]) -> dict:
    """Per-gold-label counts: n gold items, how many were predicted == gold,
    and the recall correct/n. Labels that never appear in gold are absent."""
    out: dict[str, dict] = {}
    for label in sorted({g for g in golds if g is not None}):
        n = sum(1 for g in golds if g == label)
        correct = sum(1 for g, p in zip(golds, preds) if g == label and p == label)
        out[label] = {"n": n, "correct": correct, "recall": correct / n}
    return out


def classification_metrics(rows: list[dict], labels: tuple[str, ...]) -> dict:
    golds = [row["gold"] for row in rows]
    preds = [row.get("prediction") for row in rows]
    probs = [row.get("probabilities") for row in rows]
    errors = [row.get("error") for row in rows]
    latencies = [row["latency_ms"] for row in rows if row.get("latency_ms") is not None]
    mixed_rows = [row for row in rows if "mixed" in (row.get("tags") or ())]
    mixed_golds = [row["gold"] for row in mixed_rows]
    mixed_preds = [row.get("prediction") for row in mixed_rows]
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
        "mixed_accuracy": accuracy(mixed_golds, mixed_preds) if mixed_rows else None,
        "per_label": per_label_recall(golds, preds),
        "mixed_per_label": per_label_recall(mixed_golds, mixed_preds) if mixed_rows else None,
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


# --- rescore (re-derive gold from the current dataset) ---------------------


def rescore_rows(rows: list[dict], items: dict[str, Item]) -> tuple[list[dict], dict]:
    """Re-derive each row's gold from the current dataset; drop extract/grade
    rows whose gold became null. Rows whose item is missing from the dataset
    keep their recorded gold."""
    stats = {"rows_in": len(rows), "relabelled": 0, "dropped": 0, "unknown_items": 0}
    out: list[dict] = []
    for row in rows:
        item = items.get(row["item_id"])
        if item is None:
            stats["unknown_items"] += 1
            out.append(row)
            continue
        new_gold = {
            "route": item.gold_route,
            "has_answer": item.has_answer_gold,
            "extract": item.gold_value,
            "grade": item.gold_grade,
        }.get(row["task"], row["gold"])
        if row["task"] in (EXTRACT, "grade") and new_gold is None:
            stats["dropped"] += 1
            continue
        if new_gold != row["gold"]:
            stats["relabelled"] += 1
            row = {**row, "gold": new_gold}
        out.append(row)
    stats["rows_out"] = len(out)
    return out, stats


# --- hybrid pipeline score -------------------------------------------------


def parse_hybrid_spec(spec: str) -> dict[str, str]:
    """Parse 'route=clef,has_answer=clef,grade=glm,extract=clairic' into a
    {task: model} mapping."""
    if not spec.strip():
        raise ValueError("empty hybrid spec")
    mapping: dict[str, str] = {}
    for part in spec.split(","):
        part = part.strip()
        task, sep, model = part.partition("=")
        if not sep or not task or not model:
            raise ValueError(f"bad hybrid spec element {part!r}; expected task=model")
        mapping[task] = model
    return mapping


def hybrid_rows(rows: list[dict], spec: dict[str, str], name: str) -> list[dict]:
    """Virtual rows for a hybrid pipeline: per item, every task any model ran
    becomes a step, taken from the spec's named model. A step the named model
    did not run becomes an incorrect synthetic step."""
    by_item: dict[str, dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
    for row in rows:
        by_item[row["item_id"]][row["task"]].append(row)
    virtual: list[dict] = []
    for item_id, task_rows in by_item.items():
        sample_row = next(iter(task_rows.values()))[0]
        tags = sample_row.get("tags") or []
        for task, candidates in task_rows.items():
            chosen = next(
                (row for row in candidates if row["model"] == spec.get(task)), None
            )
            if chosen is not None:
                virtual.append({**chosen, "model": name, "source_model": chosen["model"]})
            else:
                virtual.append(
                    {
                        "model": name,
                        "source_model": spec.get(task),
                        "task": task,
                        "item_id": item_id,
                        "gold": candidates[0]["gold"],
                        "prediction": None,
                        "probabilities": None,
                        "error": f"hybrid: {spec.get(task, '<unnamed>')} did not run {task} for this item",
                        "tags": tags,
                    }
                )
    return virtual


# --- flip rates (bundled vs separate variants on the same items) -----------


def flip_rates(rows: list[dict]) -> list[dict]:
    """For each base/-bundled twin pair present in the results, the share of
    items where the two variants' predictions differ, per task."""
    models = {row["model"] for row in rows}
    out: list[dict] = []
    for base in sorted(models):
        bundled = f"{base}-bundled"
        if bundled not in models:
            continue
        for task in sorted({row["task"] for row in rows}):
            base_rows = {
                row["item_id"]: row
                for row in rows
                if row["model"] == base and row["task"] == task
            }
            twin_rows = {
                row["item_id"]: row
                for row in rows
                if row["model"] == bundled and row["task"] == task
            }
            common = sorted(set(base_rows) & set(twin_rows))
            if not common:
                continue
            flips = sum(
                1
                for item_id in common
                if base_rows[item_id].get("prediction")
                != twin_rows[item_id].get("prediction")
            )
            out.append(
                {
                    "base": base,
                    "bundled": bundled,
                    "task": task,
                    "n": len(common),
                    "flip_rate": flips / len(common),
                }
            )
    return out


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
    parser.add_argument(
        "--data",
        default=None,
        help="dataset to re-derive gold from (rescore an old run without new calls)",
    )
    parser.add_argument(
        "--hybrid",
        action="append",
        default=None,
        metavar="TASK=MODEL,...",
        help="hybrid pipeline spec, e.g. route=clef,has_answer=clef,grade=glm,extract=clairic; "
        "repeatable; defaults to the two standard hybrids",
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

    rescore: dict | None = None
    if args.data:
        items = {item.id: item for item in load_items(args.data)}
        rows, rescore = rescore_rows(rows, items)
        rescore["data_file"] = Path(args.data).name
        print(
            f"Rescored against {args.data}: {rescore['relabelled']} rows relabelled, "
            f"{rescore['dropped']} dropped (gold became null), "
            f"{rescore['unknown_items']} rows with items not in the dataset"
        )
    hybrid_specs: list[tuple[str, str]] = []
    if args.hybrid:
        for spec in args.hybrid:
            hybrid_specs.append((spec, spec))
    else:
        hybrid_specs = DEFAULT_HYBRID_SPECS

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
        "rescore": rescore,
        "metrics": {},
        "pipeline": {},
        "hybrid": {},
        "flip_rates": [],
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

    # hybrid pipelines: virtual rows per spec, scored like any other pipeline
    for name, spec_text in hybrid_specs:
        try:
            spec = parse_hybrid_spec(spec_text)
        except ValueError as exc:
            print(f"Bad --hybrid spec {spec_text!r}: {exc}", file=sys.stderr)
            return 2
        virtual = hybrid_rows(rows, spec, name)
        pipeline = pipeline_metrics(virtual)
        if pipeline is None:
            continue
        pipeline_rows.append(
            [
                name,
                pipeline["n_turns"],
                pipeline["pipeline_accuracy"],
                pipeline["mixed_n_turns"],
                pipeline["mixed_pipeline_accuracy"],
            ]
        )
        summary["hybrid"][name] = {"spec": spec, **pipeline}

    # bundled vs separate on the same items
    flips = flip_rates(rows)
    summary["flip_rates"] = flips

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
    if flips:
        _print_table(
            "Flip rate (bundled vs separate variants, same items)",
            ["pair", "task", "n", "flip_rate"],
            [
                [f"{f['base']} vs {f['bundled']}", f["task"], f["n"], f["flip_rate"]]
                for f in flips
            ],
        )
    if manifest.get("calls_made") is not None:
        print(f"\nAPI calls made: {manifest['calls_made']}")
    if manifest.get("stopped_early"):
        print("WARNING: this run stopped early at its --max-calls budget.")

    # a rescored summary never overwrites the original one
    summary_name = "summary.rescored.json" if rescore else "summary.json"
    (results_dir / summary_name).write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Wrote {results_dir / summary_name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
