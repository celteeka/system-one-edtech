# Harness

How to run the benchmark, what each file does, and everything in the model
schemas that surprised us or that we had to guess. Written after the first
smoke run (2026-12-01, commit `e3d9d1f`).

## Setup

```bash
uv sync                       # creates .venv with httpx (+ pytest for dev)
cp .env.example .env          # then fill in CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN
```

Credentials are loaded from `.env` at runtime and are never printed, logged
or written to any result file.

## Running

```bash
# smoke test (five models, 6 items)
uv run python -m src.run --models clef,clef-flash,clairic,clairic-flash,glm \
    --data data/smoke.jsonl --run-id smoke-20261201 --max-calls 30

# metrics (prints tables, writes summary.json in the folder)
uv run python -m src.metrics --results results/smoke-20261201

# offline tests (no API calls)
uv run pytest -q
```

If a run crashes halfway (it happened to us: a dropped connection), resume
without re-spending calls — already-complete (model, item) pairs are skipped:

```bash
uv run python -m src.run --append --models clairic,glm --run-id smoke-20261201 \
    --max-calls 17 --calls-already 13
```

- `--max-calls` (default 50) is a hard budget guard counted per HTTP attempt,
  including retries. It stops the run and marks `stopped_early` in the manifest.
- `--calls-already` seeds the manifest total after a crash; the manifest's
  `max_calls` records `calls-already + max-calls`.
- `results/<run-id>/results.jsonl` holds one row per (item, model, task) with
  the raw model response; `manifest.json` pins model ids, observed model
  strings, date, git commit, item count, calls made; `summary.json` is written
  by metrics.

## Files

| File | What it does |
| --- | --- |
| `src/tasks.py` | Task names and label sets (route, grade), shared everywhere. |
| `src/config.py` | Loads `.env` into the environment without exposing values. |
| `src/client.py` | One Workers AI REST client: auth, timeouts, retry with backoff on 429/5xx **and transport errors**, wall-clock latency, usage, per-attempt budget counting, REST-envelope unwrapping. |
| `src/dataset.py` | JSONL loader + validation. `tasks_for_item()` decides which tasks apply (route always; extract for survey, grade for lesson items). |
| `src/models/base.py` | `TaskResult` (prediction, probabilities, raw, latency, usage, error, extras, attempts) and the `Adapter` interface with `route`/`extract`/`grade` and a default one-call-per-task `evaluate()`. |
| `src/models/clef.py` | Clef decision adapter. Route and grade become `choice` questions; Clef's per-option `probabilities` map straight onto our result type. `evaluate()` batches route+grade into one call. |
| `src/models/clairic.py` | Clairic extraction adapter. One typed `value` field per call; keeps `confidence`, `p_null`, `guess`, `span`, `valid`, `failure_reason` in `extras`. |
| `src/models/glm.py` | GLM-5.3 baseline: the same three tasks via prompts, `response_format: json_object`, `temperature: 0`. Parse failures are recorded, never silently retried. Also registers `glm-logprobs`, a variant that asks for the bare label and derives label probabilities from `top_logprobs`. |
| `src/run.py` | CLI. Streams rows, writes manifest, budget guard, append/resume mode. |
| `src/metrics.py` | Accuracy, macro-F1, multiclass Brier, ECE (10 bins), p50/p95 latency, parse-failure rate; exact + normalized match for extraction. |
| `data/smoke.jsonl` | 6 hand-written items (see the brief). |
| `tests/test_offline.py` | 13 offline tests: metrics math, JSON/logprobs parsing, dataset validation, Clef batching — no API calls. |

## Model → task coverage

| Model | route | extract | grade | Notes |
| --- | --- | --- | --- | --- |
| `clef` / `clef-flash` | yes | no | yes | route+grade batched into one call per item. |
| `clairic` / `clairic-flash` | no | yes | no | |
| `glm` | yes | yes | yes | one call per task. |
| `glm-logprobs` | yes (with probabilities) | yes (same as glm) | yes (with probabilities) | registered, **not yet exercised** — see open questions. |

The smoke run costs 28 calls this way (Clef batching saves 8): 6 per clef
model, 2 per clairic model, 12 for glm. The actual run made 23 HTTP attempts:
16 returned model output, 6 were glm's free-plan 403 rejections, and 1 was
the transient clairic disconnect. One crashed attempt was initially
mis-counted as already-spent when resuming, so the manifest total was
corrected from 22 to 23 by hand; the per-row `attempts` field added since
makes this unambiguous in future runs.

## Schema surprises and guesses

1. **REST envelope.** The schemas describe the model output, but REST wraps
   everything in `{"result": ..., "success": ..., "errors": []}`. The client
   unwraps this and turns `success: false` into an `APIError`.
2. **Clef wants the model selector twice.** The URL already names
   `@cf/cloudflare/clef`, but the body must also carry `"model": "clef"` (or
   `clef-flash`). Easy to miss; the schema's `pattern` on the input field is
   the only hint.
3. **Clef batches questions.** Up to 64 typed questions per call. We use that
   to batch route+grade per item, which is what kept the smoke test within the
   30-call budget. Consequence: the two rows share one latency and one usage
   block. For cost comparisons that is actually the realistic shape (one
   decision call per turn), but per-task latency is not separable for Clef.
4. **Clef latency had one outlier.** p95 route latency for `clef` was 4.4 s
   vs p50 0.41 s, with no retries involved (`attempts` was 1 everywhere —
   future runs record `attempts` per row; this run predates that field).
5. **Clairic reports its size, not its selector.** `clairic` responses say
   `"model": "clairic-27b"` (the schema documents this), while `clairic-flash`
   reported `"clairic-flash"`. Both are pinned in `manifest.json` under
   `observed_model`.
6. **Clairic dropped one connection.** The first `clairic` call on the zip
   item died with "Server disconnected without sending a response" — no HTTP
   status at all. The client now retries transport errors like 5xx (with
   backoff); a re-run succeeded. The zip item also carried a
   `pattern: ^\d{5}(-\d{4})?$` field hint (see below) and worked on retry, so
   the disconnect looked transient, not schema-related.
7. **Clairic text answers are "generated" answers.** They come back with
   `valid`/`complete`/`span` metadata; `guess` only appears for *typed*
   answers (date, time, duration, compute). Our zip item uses a `text` field
   with a regex `pattern` hint (zip codes must keep leading zeros, so `number`
   would be wrong). The hint is applied when the bot question mentions "zip".
8. **GLM reasoning cannot be disabled.** The schema's `reasoning_effort`
   defaults to `max` and thinking is always on. We set
   `REASONING_EFFORT = "low"` in `src/models/glm.py` as the realistic
   deployment choice for chat-turn classification — a guess the lead should
   confirm (flip the constant to change it everywhere).
9. **GLM logprobs need a different output format.** Deriving label
   probabilities from `top_logprobs` requires the label to start at the first
   generated token, so the `glm-logprobs` variant asks for the bare label word
   instead of JSON, sums top-logprob mass per label prefix and normalizes.
   Approximate by construction (top-20 tokens, first-token only for
   multi-token labels). Unit-tested offline, but never run against the API.
10. **GLM-5.3 is blocked on this account.** All 6 glm calls returned
    HTTP 403: "Model @cf/zai-org/glm-5.3 is not available on the Workers Free
    plan. Upgrade to access this model." The System One models work on the
    free plan; the generative baseline does not. This is an account/plan
    decision, not a request-shape bug, so it is left as-is in the results.

## Judgment calls worth reviewing

- **Gold grades for non-answer lesson turns.** The help-request and confused
  items are lesson items, so they get graded; we set `gold_grade:
  wrong_structure` ("not an answer following the structure") rather than
  `in_spanish` even though both messages are in Spanish. Both Clef models
  agreed with `wrong_structure`, but it is a labeling call, not a given.
- **Accuracy counts failures as wrong.** Rows with an error (parse failure,
  API error) count as incorrect predictions in accuracy/macro-F1, and are also
  reported separately as `parse`/`err` rates.
- **Brier/ECE only where probabilities exist.** Clef provides them; Clairic
  and glm currently do not (glm rows are `n/a`), so calibration is only
  comparable between clef and clef-flash today.

## Open questions

1. Can we get GLM-5.3 access (paid plan) or should the baseline switch to a
   model that is available? That changes the brief's model list, so it is the
   lead's call.
2. Is `reasoning_effort: low` the right baseline setting, or should we
   benchmark the `max` default (slower, pricier, possibly more accurate)?
3. Should `glm-logprobs` get its own small API budget to shake out against
   real responses, and is the first-token normalization acceptable for
   calibration metrics?
4. Is sharing latency/usage across batched Clef questions fine for the
   report, or do we want a per-task-latency variant that pays extra calls?
5. How should Clairic's per-value `confidence`/`p_null` compare with Clef's
   label distributions in the final calibration analysis?
