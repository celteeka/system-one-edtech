# System One models on EdTech chat: a small benchmark

Work in progress. Compares Cloudflare's System One models (Clef for decisions, Clairic for extraction) with a generative baseline (GLM-5.3) and a strict-match baseline (what many LMSs do today) on synthetic learner turns from a chat-based English course for Spanish speakers.

- Routing: answered / confused / needs_help / account_request / off_topic
- Grading: the "enjoys + -ing" lesson (copy and own-sentence exercises)
- Extraction: the single-word answer exercise
- Acceptance: false rejections and false acceptances against the acceptable set

Measures accuracy, calibration, latency, cost and acceptance. Model versions and dates are pinned in the results.

Dataset v2 (2026-12): the "enjoys + -ing" lesson - 300 synthetic turns (150 copy, 75 own, 75 word), plus a 30-item smoke subset. All learner messages come from hand-written templates, seeded (20261202); no LLM and no real learner text. Labeling rules and Seb's decisions D1-D8: `data/ANSWER_KEY.md`; every item is listed for review in `data/REVIEW.md`. The v1 dataset (survey answers) and its runs are archived under `archive/v1/` so the old numbers stay reproducible; they will be dropped before this repo goes public.

## Setup

Requires Node 24 (`.nvmrc` pins it; `nvm use`). Install dev dependencies once:

```bash
npm ci
```

Copy `.env.example` to `.env` and fill in a Cloudflare account ID and an API token with Workers AI permissions only (plus a Fireworks API key for the GLM baseline). Never commit `.env`. The strict baseline needs no credentials and makes no network calls.

`docs/schemas/` holds the Workers AI input/output schemas for each model, as fetched on 2026-12-01.

## Commands

The npm scripts map one-to-one to the previous `uv run` commands:

| Task | Now | Was |
| :--- | :--- | :--- |
| Run the benchmark | `npm run benchmark -- --models clef,clef-flash,clairic,clairic-flash,glm,strict --data data/core.jsonl --run-id core --max-calls 50` | `uv run python -m src.run ...` (same flags) |
| Score a run | `npm run metrics -- --results results/<run-id>` | `uv run python -m src.metrics ...` (same flags, incl. `--data` rescore and repeatable `--hybrid`) |
| Regenerate the dataset | `npm run make-dataset` (add `-- --check` to validate only, `-- --smoke --out data/smoke.jsonl`, `-- --review data/REVIEW.md`) | `uv run python scripts/make_dataset.py` |
| Tests (offline, no API calls) | `npm test` | `uv run pytest tests/` |
| Type check | `npm run typecheck` | - |

Runtime dependencies are zero: native `fetch`, `node:fs`, and a byte-exact port of CPython's `random.Random` (`src/pyrandom.ts`) so the seeded dataset generator stays reproducible. Dev dependencies are `typescript` (for `tsc --noEmit`) and `@types/node` only; the code runs directly through Node 24's native type stripping, so there is no build step and no `tsx`.

## Layout

```
src/tasks.ts        task + label definitions shared everywhere
src/dataset.ts      JSONL dataset loading and validation (v2 kinds)
src/config.ts       .env loading (secrets never printed)
src/client.ts       HTTP clients: retries, budgets, Workers envelope
src/models/         adapters: base, clef, clairic, glm, strict, registry
src/metrics.ts      scoring: accuracy, macro-F1, Brier, ECE, per-label
                    recall, pipeline, hybrids, rescore, flip rates,
                    false rejections / false acceptances
src/run.ts          the runner CLI (results.jsonl + manifest.json)
src/pyrandom.ts     CPython-compatible seeded RNG (MT19937)
src/pyjson.ts       Python-compatible JSON serialization + repr helpers
scripts/make_dataset.ts   deterministic dataset generator (v2)
tests/              node:test suites, incl. the offline end-to-end run
data/               core.jsonl + smoke.jsonl, ANSWER_KEY.md, REVIEW.md
archive/v1/         the v1 dataset and its runs (kept for reproducibility)
```
