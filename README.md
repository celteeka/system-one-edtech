# System One models on EdTech chat: a small benchmark

Work in progress. Compares Cloudflare's System One models (Clef for decisions, Clairic for extraction) with a generative baseline (GLM-5.3) on synthetic learner turns from a chat-based English course for Spanish speakers.

- Routing: continue / confused / needs help / off-topic
- Extraction: survey answers (name, zip code)
- Grading: lesson answers, where the wording is the answer

Measures accuracy, calibration, latency and cost. Model versions and dates are pinned in the results.

TypeScript port (2026-12): the harness was ported from Python to TypeScript before the dataset rebuild. The port is verified against the Python implementation — the tests check that the generator reproduces `data/core.jsonl` byte for byte, that the scorer reproduces the committed Python summaries (numbers equal within 1e-12, same keys), and that the adapters build the same request JSON (`tests/fixtures/parity.json` holds the Python-captured fixtures).

## Setup

Requires Node 24 (`.nvmrc` pins it; `nvm use`). Install dev dependencies once:

```bash
npm ci
```

Copy `.env.example` to `.env` and fill in a Cloudflare account ID and an API token with Workers AI permissions only (plus a Fireworks API key for the GLM baseline). Never commit `.env`.

`docs/schemas/` holds the Workers AI input/output schemas for each model, as fetched on 2026-12-01.

## Commands

The npm scripts map one-to-one to the previous `uv run` commands:

| Task | Now | Was |
| :--- | :--- | :--- |
| Run the benchmark | `npm run benchmark -- --models clef,clef-flash,clairic,clairic-flash,glm --data data/core.jsonl --run-id core --max-calls 50` | `uv run python -m src.run ...` (same flags) |
| Score a run | `npm run metrics -- --results results/core2-20261202` | `uv run python -m src.metrics ...` (same flags, incl. `--data` rescore and repeatable `--hybrid`) |
| Regenerate the dataset | `npm run make-dataset` (add `-- --check` to validate only) | `uv run python scripts/make_dataset.py` |
| Tests (offline, no API calls) | `npm test` | `uv run pytest tests/` |
| Type check | `npm run typecheck` | — |

Runtime dependencies are zero: native `fetch`, `node:fs`, and a byte-exact port of CPython's `random.Random` (`src/pyrandom.ts`) so the seeded dataset generator stays reproducible. Dev dependencies are `typescript` (for `tsc --noEmit`) and `@types/node` only; the code runs directly through Node 24's native type stripping, so there is no build step and no `tsx`.

## Layout

```
src/tasks.ts        task + label definitions shared everywhere
src/dataset.ts      JSONL dataset loading and validation
src/config.ts       .env loading (secrets never printed)
src/client.ts       HTTP clients: retries, budgets, Workers envelope
src/models/         adapters: base, clef, clairic, glm, registry
src/metrics.ts      scoring: accuracy, macro-F1, Brier, ECE, per-label
                    recall, pipeline, hybrids, rescore, flip rates
src/run.ts          the runner CLI (results.jsonl + manifest.json)
src/pyrandom.ts     CPython-compatible seeded RNG (MT19937)
src/pyjson.ts       Python-compatible JSON serialization + repr helpers
scripts/make_dataset.ts   deterministic dataset generator
tests/              node:test suites, incl. tests/parity.test.ts
data/               core.jsonl (the dataset) + ANSWER_KEY.md
results/            committed runs: rows, manifests, summaries
```
