# Harness

How to run the benchmark, what each file does, and everything in the model
schemas that surprised us or that we had to guess. Written after dev brief 1
(smoke run, commit `e3d9d1f`) and updated for dev brief 2 (Fireworks
baseline, task changes, the 300-turn dataset; no API calls were made for
brief 2 — the Fireworks terms issue is on HOLD).

## Setup

```bash
uv sync                       # creates .venv with httpx (+ pytest for dev)
cp .env.example .env          # then fill in the keys you need
```

Credentials are loaded from `.env` at runtime and are never printed, logged
or written to any result file. `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`
serve the Workers AI models (clef, clairic); `FIREWORKS_API_KEY` serves the
GLM baseline when `--glm-provider fireworks` (the default). Only the
credentials of the providers actually in a run are required.

## Running

```bash
# the full set of models (do not run until the lead approves the dataset)
uv run python -m src.run --models clef,clef-flash,clairic,clairic-flash,glm \
    --data data/core.jsonl --run-id core --max-calls <budget>

# regenerate / check the dataset (deterministic, no API calls)
uv run python scripts/make_dataset.py            # writes data/core.jsonl
uv run python scripts/make_dataset.py --check    # validate + summary only

# metrics (prints tables, writes summary.json in the folder)
uv run python -m src.metrics --results results/<run-id>

# rescore an old run against the current dataset (no new API calls; gold is
# re-derived, extract/grade rows whose gold became null are dropped; writes
# summary.rescored.json and leaves summary.json untouched)
uv run python -m src.metrics --results results/<run-id> --data data/core.jsonl

# hybrid pipeline score (repeatable; defaults to the two standard hybrids
# clef+glm-grade and clef+glm-grade+glm-extract)
uv run python -m src.metrics --results results/<run-id> \
    --hybrid route=clef,has_answer=clef,grade=glm,extract=clairic

# subset runs for side tests (ids or a stratified sample; manifest records it)
uv run python -m src.run --models clef-bundled --data data/core.jsonl \
    --sample 60 --seed 1 --run-id bundled-60 --max-calls <budget>
uv run python -m src.run --models clef --data data/core.jsonl --ids-file ids.txt ...

# offline tests (no API calls)
uv run pytest -q
```

If a run crashes halfway, resume without re-spending calls — already-complete
(model, item) pairs are skipped:

```bash
uv run python -m src.run --append --models clairic,glm --run-id core \
    --max-calls 17 --calls-already 13
```

- `--max-calls` (default 50) is a hard budget guard counted per HTTP attempt,
  including retries, **across all providers** (the clients share one budget).
  It stops the run and marks `stopped_early` in the manifest.
- `--glm-provider {fireworks,workers}` picks the transport for the GLM
  baseline: Fireworks `accounts/fireworks/models/glm-5p3` (default) or
  Workers AI `@cf/zai-org/glm-5.3`. Both speak the OpenAI chat-completions
  shape, so the adapter is unchanged; the manifest records which was used.
- `--calls-already` seeds the manifest total after a crash; the manifest's
  `max_calls` records `calls-already + max-calls`.
- `results/<run-id>/results.jsonl` holds one row per (item, model, task) with
  the raw model response, gold, prediction, probabilities, per-attempt
  latency (`latency_ms`), total-with-retries latency (`latency_total_ms`),
  attempts, usage, and the request settings used; `manifest.json` pins model
  ids, observed model strings, settings, date, git commit, item count, the
  subset used (if any), calls made; `summary.json` is written by metrics
  (`summary.rescored.json` when rescoring with `--data`).
- `--ids-file` runs exactly the listed item ids; `--sample N --seed S` draws
  a deterministic subset stratified by gold route (largest-remainder
  allocation), so bundled vs separate variants can be compared on the same
  items — metrics prints the flip rate (share of items where the two
  variants' predictions differ, per task).

## Files

| File | What it does |
| --- | --- |
| `src/tasks.py` | Task names (route, has_answer, extract, grade), label sets, route precedence (`needs_help` > `account_request` > `answered` > `confused` > `off_topic`). |
| `src/config.py` | Loads `.env` into the environment without exposing values. |
| `src/client.py` | HTTP clients with shared retry/budget/latency plumbing: `WorkersAIClient` (Cloudflare REST, per-model URL, `result`/`success` envelope) and `FireworksClient` (OpenAI-compatible chat completions, fixed URL). Retries 429/5xx **and transport errors** with backoff; records the successful attempt's latency plus total-with-retries; `CallBudget` counts attempts across providers. |
| `src/dataset.py` | JSONL loader + validation (language, secondary_route/mixed tag, answers-kept grade rules). `Item.has_answer_gold` derives the has_answer gold. `tasks_for_item()`: route and has_answer always; extract/grade only on items with a non-null gold (measured independently of routing errors). |
| `src/models/base.py` | `TaskResult` (prediction, probabilities, raw, latencies, usage, error, extras, attempts) and the `Adapter` interface with `route`/`extract`/`grade`, a per-task default `evaluate()` and a `settings` property recorded in results. |
| `src/models/clef.py` | Clef decision adapter; route criteria include `account_request`. Default: route, has_answer and grade in **separate** requests (has_answer uses Clef's noul yes/no question type and yields {"yes": p, "no": 1-p}); `clef-bundled` / `clef-flash-bundled` variants batch route+grade into one call, with has_answer still on its own. |
| `src/models/clairic.py` | Clairic extraction adapter. Keeps `confidence`, `p_null`, `guess`, `span`, `valid`, `failure_reason` in `extras`; zip questions get a `^\d{5}(-\d{4})?$` pattern hint. The `-norm` side-test variants preprocess zip messages only: spelled digits (en/es) → digits, digit-group separators collapsed (`normalize_zip_message`, pure); the preprocessed text is recorded in `extras.preprocessed_message`. |
| `src/models/glm.py` | GLM-5.3 baseline on a pluggable transport (Fireworks by default, Workers AI via `--glm-provider workers`). Tasks: route, has_answer, extract, grade. `response_format: json_object`, `temperature: 0`, `reasoning_effort: "low"`; records `finish_reason`, where reasoning appeared and reasoning tokens per call. Parse failures are recorded, never silently retried. `glm-logprobs` asks for the bare label and derives label probabilities from `top_logprobs` (5). |
| `src/run.py` | CLI: model selection, provider-aware credentials, shared budget, append/resume, subset runs (`--ids-file`, `--sample N --seed S` stratified by gold route), manifest with settings and subset info. |
| `src/metrics.py` | Accuracy, macro-F1, multiclass Brier, ECE (10 bins), p50/p95 latency (successful attempt), parse-failure rate; **mixed-item accuracy** reported separately; extraction exact + normalized match where None==None counts and zips compare digit-wise; **pipeline score** (route → if has_answer → extract/grade; a turn is correct only if every step it ran is correct); **rescore** (`--data`: re-derive gold, drop null-gold rows); **hybrid** pipelines (`--hybrid task=model,...`, two defaults); **flip rate** between bundled and separate variants. |
| `scripts/make_dataset.py` | Seeded, deterministic generator for `data/core.jsonl` (300 hand-templated items, no LLM). Self-validating: asserts the route/kind/language/mixed/grade/has_answer mix and runs the shared validator on the output. |
| `data/smoke.jsonl` | 9 hand-written items covering every labeling rule: clean answers, previous_question (null value), ALL-CAPS (correct), in_spanish, pure help, mixed help with a kept answer, confused. |
| `data/core.jsonl` | The 300-item dataset (see `data/ANSWER_KEY.md`). |
| `data/ANSWER_KEY.md` | Labeling rules: precedence, small_error vs wrong_structure, when `gold_value`/`gold_grade` are null, zip canonicalization. |
| `tests/test_offline.py` | 52 offline tests: metrics math (incl. None==None extraction matching, digit-wise zip match, mixed accuracy, has_answer Brier, pipeline score, rescore, hybrid specs, flip rates), dataset validation, adapters with fake clients (incl. has_answer calls, Clef noul parsing, clairic-norm preprocessing), both HTTP clients over `httpx.MockTransport` (retry, budget sharing, truncation, envelope), dataset generator determinism and Seb's labeling decisions, runner subset selection. No API calls. |

## Model → task coverage

| Model | route | has_answer | extract | grade | Notes |
| --- | --- | --- | --- | --- | --- |
| `clef` / `clef-flash` | yes | yes (noul) | no | yes | separate requests by default. |
| `clef-bundled` / `clef-flash-bundled` | yes | yes (own call) | no | yes | route+grade batched; has_answer always its own call. |
| `clairic` / `clairic-flash` | no | no | yes | no | |
| `clairic-norm` / `clairic-flash-norm` | no | no | yes | no | side test: zip-message preprocessing before extraction. |
| `glm` | yes | yes | yes | yes | one call per task; Fireworks or Workers transport. |
| `glm-logprobs` | yes (with probabilities) | yes (with probabilities) | yes (same as glm) | yes (with probabilities) | bare-label output; probabilities from `top_logprobs` (5); exercised on the Fireworks smoke run. |

Call cost per item: clef models 3 on answered lesson turns (route, has_answer,
grade), fewer elsewhere; clairic 1; glm 1 per task. For the full 300-item
core.jsonl that is roughly: clef ~800, clairic ~160, glm ~800 calls — the
lead sizes `--max-calls` accordingly (batched variants halve the clef
route+grade share).

## Status of runs so far

- `results/smoke-20261201/` (brief 1): clef, clef-flash, clairic,
  clairic-flash completed on `data/smoke.jsonl`; glm rows are HTTP 403
  errors from the Cloudflare Workers Free plan (the baseline has since moved
  to Fireworks).
- `results/smoke2-fireworks/` (brief 2, after Seb lifted the hold): `glm`
  and `glm-logprobs` on the pre-brief-3 `data/smoke.jsonl` (6 items), exactly
  20 Fireworks calls, no retries, no errors. All 20 predictions matched gold
  (route, grade and extraction). Findings: `finish_reason: "stop"` on every
  call; no `reasoning_content` field and clean `content` (see item 7 below);
  `usage.completion_tokens_details.reasoning_tokens` present but **0 on all
  20 calls** — with `reasoning_effort: "low"` GLM-5.3 did no reasoning at
  all on these tiny classification turns (completion tokens averaged ~7).
  Prompt tokens averaged ~151 per call, total spend 3,152 tokens.
  Latency p50 ~800 ms, max ~2.1 s. The logprobs variant's derived
  probabilities were degenerate (1.0 on the predicted label) — see item 8.
- Brief 3 made **zero** API calls (labeling changes only): ALL-CAPS →
  `correct`, answers kept inside help/account turns, the new `has_answer`
  task and the pipeline score. `data/core.jsonl` regenerated (summary in
  ANSWER_KEY.md), `data/smoke.jsonl` extended to 9 items.
- Brief 4 also made **zero** API calls: the previous_question relabel (core
  regenerated, same seed: 167 answered / 43 off_topic, has_answer 207/93),
  `--data` rescoring, hybrid pipeline specs, flip rates, the
  `clairic-norm` variants and runner subset support.

## Schema surprises and guesses (from brief 1, still true)

1. **REST envelope.** Cloudflare wraps model output in
   `{"result": ..., "success": ..., "errors": []}`; the client unwraps it and
   turns `success: false` into an `APIError`. Fireworks returns the plain
   OpenAI body — the client does no unwrapping there.
2. **Clef wants the model selector twice** — URL and body `"model": "clef"`.
3. **Clef latency had one 4.4 s outlier** in the smoke run (no retries
   involved; `attempts` is now recorded per row).
4. **Clairic reports its size, not its selector**: `clairic` →
   `"clairic-27b"`, `clairic-flash` → `"clairic-flash"`; pinned per model in
   the manifest's `observed_model`.
5. **Clairic dropped one connection** (no HTTP status) in the smoke run;
   transport errors are retried like 5xx since.
6. **Clairic text answers are "generated" answers** with `valid`/`span`
   metadata; `guess` only appears for typed answers. Zip fields use `text`
   with a regex hint so leading zeros survive.
7. **GLM reasoning on Fireworks** (confirmed in the smoke run): the
   parameter is the OpenAI-style `reasoning_effort` ("low" is what we send).
   With "low" on these short turns the model did **zero** reasoning:
   `reasoning_tokens` was 0 on all 20 calls, `message` has only
   `role`/`content` (no `reasoning_content`), and `content` is clean JSON or
   the bare label. In the logprobs token stream the first token can be
   `</think>` — the close of an empty think block, stripped from
   `message.content` but visible in `choices[0].logprobs.content`. Each
   result row records this in `extras.reasoning_in` / `extras.reasoning_chars`
   and in `usage`.
8. **GLM logprobs**: the `glm-logprobs` variant asks for the bare label word
   so first-token `top_logprobs` map to labels (top_logprobs: 5 per the
   brief). The `</think>` first token means the useful position is the
   *second* token; the derivation scans the first few positions and uses the
   first one with label mass. In the smoke run the derived distributions
   were degenerate — probability 1.0 on the predicted label (temperature 0 +
   a very confident first token), so Brier/ECE were 0.000 on 8 rows. Treat
   those calibration numbers cautiously until a bigger, noisier sample
   exists.

## Judgment calls worth reviewing

- **[Seb, brief 4]** `previous_question` turns are `off_topic` with
  `has_answer: no` and null value/grade — an answer to the previous question
  is not an answer to this one. Off-topic turns go to the "learner flow"
  router (re-ask or move on). Relabelled after the first full run, when all
  four routing models labeled these items off_topic; original rule in git
  history. Route/has_answer prompts updated to match ("an answer to a
  different or earlier question does not count").
- **[Seb, brief 3]** ALL-CAPS with intact structure grades `correct`
  (course/account-level setting in a real product; the benchmark uses
  "correct"). Broken structure ("i live san mateo") stays `wrong_structure`.
- **[Seb, brief 3]** Filler turns are `off_topic`; the product response is a
  gentle re-ask, not a "wrong" verdict.
- **[Seb, brief 3]** Answers inside help/account turns are kept: `gold_value`
  / `gold_grade` are filled whenever route or secondary route is `answered`;
  `has_answer` gold is derived the same way (220 yes / 80 no). Route
  precedence still decides `gold_route`.
- `previous_question` turns: `has_answer` gold `yes` (routing consistency),
  but value null / grade `wrong_structure` — documented in ANSWER_KEY.md.
- **Route precedence** implemented exactly as specified; the generator
  asserts gold ranks above secondary on all 45 mixed items.
- **Extraction None==None is a match**, and zips compare digit-wise
  ("94 402" matches "94402"); spoken zips ("nine four four zero two") only
  match if the model converts them to digits.
- **Pipeline score**: a turn is correct only if every step the model ran for
  it is correct (route, has_answer, extract/grade where gold is non-null);
  extraction steps count via the normalized match. Models without route rows
  (clairic) have no pipeline score.

## Open questions

1. The logprobs-derived label probabilities look degenerate at temperature 0
   (all mass on one token). Worth a small experiment with temperature > 0 or
   `top_logprobs` > 5 before trusting Brier/ECE for `glm-logprobs`.
2. Should the eventual benchmark also run `clef-bundled` (half the calls,
   shared latency) or only the separate-call variants?
3. GLM used 0 reasoning tokens at `reasoning_effort: "low"` on smoke-sized
   turns; if bigger prompts (core.jsonl) trigger real reasoning, cost and
   latency will jump — watch `reasoning_tokens` per row.
4. How should Clairic's per-value `confidence`/`p_null` compare with Clef's
   label distributions in the calibration analysis?
