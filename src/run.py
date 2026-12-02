"""CLI: run tasks for each (model, item) and write results.jsonl + manifest.json.

Usage:
    uv run python -m src.run --models clef,clef-flash,clairic,clairic-flash,glm \
        --data data/core.jsonl --run-id core --max-calls 50

To resume a crashed run without re-spending calls:
    uv run python -m src.run --append --models clairic,glm --run-id core \
        --max-calls 17 --calls-already 13
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from random import Random

from src.client import (
    APIError,
    BudgetExceeded,
    CallBudget,
    FireworksClient,
    WorkersAIClient,
)
from src.config import load_env, require_env
from src.dataset import Item, load_items, tasks_for_item
from src.models import GLM_MODELS, WORKERS_MODELS, build_registry
from src.models.base import TaskResult

DEFAULT_MODELS = "clef,clef-flash,clairic,clairic-flash,glm"
# has_answer gold is derived (see Item.has_answer_gold), not stored in the JSONL
_GOLD_FIELD = {
    "route": "gold_route",
    "has_answer": "has_answer_gold",
    "extract": "gold_value",
    "grade": "gold_grade",
}


def git_commit() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (subprocess.CalledProcessError, OSError):
        return "unknown"


def select_items(
    items: list[Item],
    *,
    ids: list[str] | None = None,
    sample_n: int | None = None,
    seed: int | None = None,
) -> list[Item]:
    """Subset selection for side tests. Pure and deterministic.

    - ids: keep exactly those item ids (dataset order); unknown ids error.
    - sample_n: stratified by gold_route, proportionally allocated (largest
      remainder), drawn with a seeded RNG, then shuffled.
    """
    if ids is not None and sample_n is not None:
        raise ValueError("use either --ids-file or --sample, not both")
    if ids is not None:
        by_id = {item.id: item for item in items}
        missing = [item_id for item_id in ids if item_id not in by_id]
        if missing:
            raise ValueError(f"unknown item ids (first 5): {missing[:5]}")
        return [item for item in items if item.id in set(ids)]
    if sample_n is not None:
        if sample_n <= 0:
            raise ValueError("--sample must be positive")
        if sample_n > len(items):
            raise ValueError(f"--sample {sample_n} exceeds the {len(items)} items loaded")
        rng = Random(seed if seed is not None else 0)
        groups: dict[str, list[Item]] = {}
        for item in items:
            groups.setdefault(item.gold_route, []).append(item)
        total = len(items)
        raw = {route: sample_n * len(group) / total for route, group in groups.items()}
        quotas = {route: math.floor(quota) for route, quota in raw.items()}
        remainder = sample_n - sum(quotas.values())
        by_remainder = sorted(raw, key=lambda route: raw[route] - quotas[route], reverse=True)
        for route in by_remainder[:remainder]:
            quotas[route] += 1
        for route, quota in quotas.items():
            assert quota <= len(groups[route]), f"quota overflow for route {route}"
        selected: list[Item] = []
        for route in sorted(groups):
            selected.extend(rng.sample(groups[route], quotas.get(route, 0)))
        rng.shuffle(selected)
        return selected
    return items


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="src.run", description=__doc__)
    parser.add_argument(
        "--models",
        default=DEFAULT_MODELS,
        help="comma-separated adapter names (default: clef,clef-flash,clairic,clairic-flash,glm)",
    )
    parser.add_argument("--data", default="data/smoke.jsonl")
    parser.add_argument(
        "--out",
        default=None,
        help="results folder; default results/<run-id>",
    )
    parser.add_argument("--run-id", default=None)
    parser.add_argument(
        "--ids-file",
        default=None,
        help="run only the item ids in this file (one per line)",
    )
    parser.add_argument(
        "--sample",
        type=int,
        default=None,
        help="run a random subset of N items, stratified by gold route",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=0,
        help="seed for --sample (default 0)",
    )
    parser.add_argument(
        "--max-calls",
        type=int,
        default=50,
        help="hard budget guard: stop this invocation at this many API calls, "
        "counted across all providers",
    )
    parser.add_argument(
        "--glm-provider",
        choices=("fireworks", "workers"),
        default="fireworks",
        help="transport for the glm/glm-logprobs baseline: fireworks "
        "(accounts/fireworks/models/glm-5p3, default) or workers "
        "(@cf/zai-org/glm-5.3)",
    )
    parser.add_argument(
        "--append",
        action="store_true",
        help="append to an existing results folder, skipping (model, item) pairs already complete",
    )
    parser.add_argument(
        "--calls-already",
        type=int,
        default=0,
        help="API calls already spent on this run before a crash; added to the manifest total",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    load_env()

    model_names = [name.strip() for name in args.models.split(",") if name.strip()]
    known = WORKERS_MODELS | GLM_MODELS
    unknown = [name for name in model_names if name not in known]
    if unknown:
        print(
            f"Unknown models: {unknown}; available: {sorted(known)}",
            file=sys.stderr,
        )
        return 2

    # Only require the credentials of the providers actually in use.
    budget = CallBudget(args.max_calls)
    uses_glm = any(name in GLM_MODELS for name in model_names)
    needs_workers = any(name in WORKERS_MODELS for name in model_names) or (
        uses_glm and args.glm_provider == "workers"
    )
    needs_fireworks = uses_glm and args.glm_provider == "fireworks"
    workers_client = None
    fireworks_client = None
    if needs_workers:
        workers_client = WorkersAIClient(
            require_env("CLOUDFLARE_ACCOUNT_ID"),
            require_env("CLOUDFLARE_API_TOKEN"),
            budget=budget,
        )
    if needs_fireworks:
        fireworks_client = FireworksClient(
            require_env("FIREWORKS_API_KEY"),
            budget=budget,
        )
    registry = build_registry(workers_client, fireworks_client, glm_provider=args.glm_provider)

    run_id = args.run_id or datetime.now(timezone.utc).strftime("run-%Y%m%d-%H%M%S")
    out_dir = Path(args.out) if args.out else Path("results") / run_id
    out_dir.mkdir(parents=True, exist_ok=True)

    items = load_items(args.data)
    subset: dict | None = None
    if args.ids_file or args.sample is not None:
        ids = None
        if args.ids_file:
            ids = [
                line.strip()
                for line in Path(args.ids_file).read_text(encoding="utf-8").splitlines()
                if line.strip() and not line.startswith("#")
            ]
        try:
            items = select_items(
                items, ids=ids, sample_n=args.sample, seed=args.seed
            )
        except ValueError as exc:
            print(f"Error selecting items: {exc}", file=sys.stderr)
            return 2
        subset = (
            {"ids_file": Path(args.ids_file).name, "id_count": len(ids)}
            if ids is not None
            else {"sample_n": args.sample, "seed": args.seed}
        )
        print(f"Running on a subset of {len(items)} items: {subset}")

    results_path = out_dir / "results.jsonl"
    existing_rows: list[dict] = []
    if args.append and results_path.exists():
        existing_rows = [
            json.loads(line)
            for line in results_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
    completed: dict[tuple[str, str], set[str]] = {}
    for row in existing_rows:
        completed.setdefault((row["model"], row["item_id"]), set()).add(row["task"])

    rows_written = 0
    stopped_early = False
    observed_models: dict[str, str] = {}

    with results_path.open("a" if args.append else "w", encoding="utf-8") as out:
        for model_name in model_names:
            adapter = registry[model_name]
            print(f"== {model_name} ({adapter.model_id})")
            for item in items:
                done = completed.get((model_name, item.id), set())
                tasks = [
                    task
                    for task in tasks_for_item(item)
                    if task in adapter.tasks and task not in done
                ]
                if not tasks:
                    print(f"  {item.id} [skip: already complete]")
                    continue
                try:
                    results = adapter.evaluate(item, tasks)
                except BudgetExceeded:
                    print(
                        f"BUDGET: stopping before {model_name}/{item.id} "
                        f"({budget.calls_made} calls made)"
                    )
                    stopped_early = True
                    break
                except APIError as exc:
                    results = {
                        task: TaskResult(
                            model=adapter.name,
                            model_id=adapter.model_id,
                            task=task,
                            item_id=item.id,
                            error=f"api_error: {str(exc)[:200]}",
                        )
                        for task in tasks
                    }
                for task in tasks:
                    result = results[task]
                    if model_name not in observed_models:
                        raw_model = (
                            result.raw.get("model") if isinstance(result.raw, dict) else None
                        )
                        if raw_model:
                            observed_models[model_name] = str(raw_model)
                    row = {
                        "run_id": run_id,
                        "model": result.model,
                        "model_id": result.model_id,
                        "task": task,
                        "item_id": item.id,
                        "question_kind": item.question_kind,
                        "language": item.language,
                        "tags": list(item.tags),
                        "secondary_route": item.secondary_route,
                        "gold": getattr(item, _GOLD_FIELD[task]),
                        "prediction": result.prediction,
                        "probabilities": result.probabilities,
                        "latency_ms": result.latency_ms,
                        "latency_total_ms": result.total_latency_ms,
                        "attempts": result.attempts,
                        "usage": result.usage,
                        "error": result.error,
                        "extras": result.extras,
                        "request_settings": adapter.settings,
                        "raw": result.raw,
                    }
                    out.write(json.dumps(row, ensure_ascii=False) + "\n")
                    rows_written += 1
                status = (
                    "ok"
                    if all(not results[task].error for task in tasks)
                    else "ERROR"
                )
                print(f"  {item.id} [{','.join(tasks)}] {status}")
            if stopped_early:
                break

    all_models: dict[str, dict] = {}
    for row in existing_rows:
        all_models[row["model"]] = {
            "name": row["model"],
            "model_id": row["model_id"],
            "observed_model": (row.get("raw") or {}).get("model"),
        }
    for name in model_names:
        entry = all_models.setdefault(
            name,
            {"name": name, "model_id": registry[name].model_id, "observed_model": None},
        )
        if observed_models.get(name):
            entry["observed_model"] = observed_models[name]
        entry["settings"] = registry[name].settings

    manifest = {
        "run_id": run_id,
        "date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "git_commit": git_commit(),
        "models": list(all_models.values()),
        "data_file": Path(args.data).name,
        "item_count": len(items),
        "subset": subset,
        "max_calls": args.calls_already + args.max_calls,
        "calls_made": args.calls_already + budget.calls_made,
        "rows_written": len(existing_rows) + rows_written,
        "stopped_early": stopped_early,
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    if workers_client:
        workers_client.close()
    if fireworks_client:
        fireworks_client.close()
    print(f"Wrote {rows_written} rows, {budget.calls_made} API calls -> {out_dir}")
    if stopped_early:
        print("WARNING: run stopped early at the --max-calls budget; results are partial.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
