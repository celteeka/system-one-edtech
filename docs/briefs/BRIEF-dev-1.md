# Dev brief 1: benchmark harness and smoke test

You are the developer. The lead (Claude) orchestrates and reviews; Seb owns the repo. Work only in /Users/seb/projects/celteeka/system-one-edtech.

## Rules

- **Secrets:** credentials are in `.env` (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`). Load them at runtime. Never print, log, echo, write or commit their values, and never put them in result files or error messages.
- **No git writes:** don't commit, push or create branches. The lead reviews and commits.
- **Budget:** the whole project has $10 for API calls. In this brief, make at most ~30 real API calls in total (the smoke test). No loops over large data yet.
- Python 3.12, `uv` for the environment, `httpx` for HTTP. Keep dependencies minimal. Type hints, small modules.

## Context

We compare Cloudflare Workers AI models on synthetic learner chat turns from an English course for Spanish speakers:

- decision: `@cf/cloudflare/clef`, `@cf/cloudflare/clef-flash`
- extraction: `@cf/cloudflare/clairic`, `@cf/cloudflare/clairic-flash`
- generative baseline: `@cf/zai-org/glm-5.3`

Input/output JSON schemas for each are in `docs/schemas/`. Read them; they are the source of truth for request shapes. REST endpoint: `POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}` with `Authorization: Bearer <token>`.

Three tasks per learner message:
1. **route:** `answered` / `confused` / `needs_help` / `off_topic`
2. **extract** (survey questions, e.g. name, zip code): the value
3. **grade** (lesson questions, e.g. "Where do you live?" expecting "I live in <city>"): `correct` / `small_error` / `wrong_structure` / `in_spanish`

## Build

1. `src/` package with:
   - `client.py`: one Workers AI client (timeouts, retries with backoff on 429/5xx, records wall-clock latency and any usage/billing fields the response returns).
   - `models/`: one adapter per approach, each exposing `route(item)`, `extract(item)`, `grade(item)` where applicable, returning a common result type: predicted label or value, a probability per label when available (dict), raw response, latency ms, usage.
     - Clef adapter: route and grade as decision questions; probabilities from Clef.
     - Clairic adapter: extract as typed fields; keep `confidence`, `p_null`, `guess`.
     - GLM-5.3 adapter: same three tasks via a prompt asking for JSON; parse failures are recorded as failures, not retried silently. If the schema shows logprobs support, add a variant that derives label probabilities from them.
   - `dataset.py`: JSONL loader. Item fields: `id`, `question_kind` (`survey` | `lesson`), `bot_question`, `expected_pattern` (lesson only), `learner_message`, `gold_route`, `gold_value` (survey), `gold_grade` (lesson), `tags` (e.g. `spanglish`, `all_caps`, `typo`).
   - `run.py`: CLI `python -m src.run --models clef,glm --data data/x.jsonl --out results/<run-id>/`. Writes one JSONL row per (item, model, task) with the raw response, plus a `manifest.json` (model ids, date, git commit, item count). Hard budget guard: a `--max-calls` flag (default 50) that stops the run.
   - `metrics.py`: accuracy, macro-F1, Brier score, expected calibration error (10 bins), p50/p95 latency, parse-failure rate; exact-match and normalized match for extraction. Reads a results folder, prints a table, writes `summary.json`.
2. `data/smoke.jsonl`: 6 hand-written items covering: a survey name answer ("Call me Ben"), a zip code answer, a correct lesson answer ("I live in San Mateo"), a lesson answer in Spanish ("Vivo en San Mateo"), a help request ("Por favor, esto no funciona, que alguien me ayude"), and a confused one ("¿qué significa live?").
3. Run the smoke test once across all five models (≤30 calls), then `metrics.py` on it.
4. `docs/HARNESS.md`: how to run, what each file does, and anything in the schemas that surprised you or that you had to guess.

## Report

Reply with: what you built (file list), the smoke-test table, total API calls made, any request-shape guesses or errors, and open questions. End your final message with the exact line: `DEV-1-DONE`
