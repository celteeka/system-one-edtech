# Harness

How to run the benchmark, what each file does, and everything in the model
schemas that surprised us or that we had to guess. Updated for the
TypeScript port (dev brief 3) and dataset v2, the "enjoys + -ing" lesson
(dev brief 4). No API calls were made for the v2 work; the strict baseline
and the end-to-end test run fully offline.

## Setup

```bash
nvm use                       # Node 24 (.nvmrc)
npm ci                        # typescript + @types/node (dev deps only)
cp .env.example .env          # then fill in the keys you need
```

Credentials are loaded from `.env` at runtime and are never printed, logged
or written to any result file. `CLOUDFLARE_ACCOUNT_ID` /
`CLOUDFLARE_API_TOKEN` serve the Workers AI models (clef, clairic);
`FIREWORKS_API_KEY` serves the GLM baseline when `--glm-provider fireworks`
(the default). Only the credentials of the providers actually in a run are
required; the `strict` baseline needs none.

## Running

```bash
# the full set of models (do not run until the lead approves the dataset)
npm run benchmark -- --models clef,clef-flash,clairic,clairic-flash,glm,strict \
    --data data/core.jsonl --run-id core --max-calls <budget>

# regenerate / check the dataset (deterministic, no API calls)
npm run make-dataset                                        # writes data/core.jsonl
npm run make-dataset -- --check                             # validate + summary only
npm run make-dataset -- --smoke --out data/smoke.jsonl      # the 30-item subset
npm run make-dataset -- --review data/REVIEW.md             # review tables for all 300

# metrics (prints tables, writes summary.json in the folder)
npm run metrics -- --results results/<run-id>

# rescore an old run against the current dataset (no new API calls; gold and
# accepted answers are re-derived, extract/grade rows whose gold became null
# are dropped; writes summary.rescored.json and leaves summary.json untouched)
npm run metrics -- --results results/<run-id> --data data/core.jsonl

# hybrid pipeline score (repeatable; defaults to the two standard hybrids
# clef+glm-grade and clef+glm-grade+glm-extract)
npm run metrics -- --results results/<run-id> \
    --hybrid route=clef,has_answer=clef,grade=glm,extract=clairic

# subset runs for side tests (ids or a stratified sample; manifest records it)
npm run benchmark -- --models clef-bundled --data data/core.jsonl \
    --sample 60 --seed 1 --run-id bundled-60 --max-calls <budget>
npm run benchmark -- --models clef --data data/core.jsonl --ids-file ids.txt ...

# offline tests (no API calls; includes an end-to-end strict run + metrics)
npm test
```

If a run crashes halfway, resume without re-spending calls - already-complete
(model, item) pairs are skipped:

```bash
npm run benchmark -- --append --models clairic,glm --run-id core \
    --max-calls 17 --calls-already 13
```

- `--max-calls` (default 50) is a hard budget guard counted per HTTP attempt,
  including retries, **across all providers** (the clients share one budget).
  It stops the run and marks `stopped_early` in the manifest. The strict
  baseline never spends calls.
- `--glm-provider {fireworks,workers}` picks the transport for the GLM
  baseline: Fireworks `accounts/fireworks/models/glm-5p3` (default) or
  Workers AI `@cf/zai-org/glm-5.3`. Both speak the OpenAI chat-completions
  shape, so the adapter is unchanged; the manifest records which was used.
- `--calls-already` seeds the manifest total after a crash; the manifest's
  `max_calls` records `calls-already + max-calls`.
- `results/<run-id>/results.jsonl` holds one row per (item, model, task) with
  the raw model response, gold, the item's `accepted` answers, prediction,
  probabilities, per-attempt latency (`latency_ms`), total-with-retries
  latency (`latency_total_ms`), attempts, usage, and the request settings
  used; `manifest.json` pins model ids, observed model strings, settings,
  date, git commit, item count, the subset used (if any), calls made;
  `summary.json` is written by metrics (`summary.rescored.json` when
  rescoring with `--data`).
- `--ids-file` runs exactly the listed item ids; `--sample N --seed S` draws a
  deterministic subset stratified by gold route (largest-remainder
  allocation), so bundled vs separate variants can be compared on the same
  items - metrics prints the flip rate (share of items where the two
  variants' predictions differ, per task).

## Dataset v2 in one paragraph

One lesson: "in English, two verbs can't sit next to each other, so the
second one takes -ing", with the sentences "She enjoys cooking for her
neighbors." / "She enjoys walking to work." / "She enjoys learning new
words." Three exercises: `copy` (text me a sentence from the text, graded
against it), `own` (write your own enjoy(s) + verb-ing sentence, graded on
the rule), `word` (text me the word after 'enjoys', extracted; the accepted
word is `walking`). Grade labels: correct, small_error, wrong_sentence
(copy only), wrong_structure, in_spanish. UK spelling and one-letter typos
are correct (Seb's D1, D2); paraphrases on copy are wrong_structure (D4);
acceptable = correct + small_error (D8). Routes, precedence, mixed intents,
has_answer and answers-kept-in-help/account-turns work as in v1. Rules and
examples: `data/ANSWER_KEY.md`; all 300 items: `data/REVIEW.md`.

## Files

| File | What it does |
| --- | --- |
| `src/tasks.ts` | Task names (route, has_answer, extract, grade), label sets (grade gains `wrong_sentence` in v2), route precedence (`needs_help` > `account_request` > `answered` > `confused` > `off_topic`). |
| `src/definitions.ts` | **The single source of truth for the route definitions, has_answer and the precedence rule** (route definitions v2, 2026-12-07). The Clef route criteria, the Clef has_answer noul and the GLM label lists all build their text from it, so every model reads the same words the answer key uses. Route definitions v2: the first v2 run used v1 wording that contradicted D3/D4/D6; definitions rewritten to match the key, labels unchanged. Both runs are kept. |
| `src/config.ts` | Loads `.env` into the environment without exposing values. |
| `src/client.ts` | HTTP clients with shared retry/budget/latency plumbing: `WorkersAIClient` (Cloudflare REST, per-model URL, `result`/`success` envelope) and `FireworksClient` (OpenAI-compatible chat completions, fixed URL). Retries 429/5xx **and transport errors** with backoff; records the successful attempt's latency plus total-with-retries; `CallBudget` counts attempts across providers. Transport is injectable, so tests mock responses with no network. |
| `src/dataset.ts` | JSONL loader + validation for the v2 kinds (copy/own/word): accepted-answer rules, answers-kept grade rules, empty-message items allowed. `Item.has_answer_gold` derives the has_answer gold; `accepted` carries the pipe-separated answers a strict-match LMS would configure. |
| `src/models/base.ts` | `TaskResult` (prediction, probabilities, raw, latencies, usage, error, extras, attempts) and the `Adapter` interface with `route`/`extract`/`grade`/`has_answer`, a per-task default `evaluate()` and a `settings` property recorded in results. |
| `src/models/clef.ts` | Clef decision adapter; route criteria include `account_request`. Default: route, has_answer and grade in **separate** requests (has_answer uses Clef's noul yes/no question type and yields {"yes": p, "no": 1-p}); `clef-bundled` / `clef-flash-bundled` variants batch route+grade into one call, with has_answer still on its own. The grade question carries the five v2 labels, the target sentence and the lesson rule. |
| `src/models/clairic.ts` | Clairic extraction adapter for the word exercise. Keeps `confidence`, `p_null`, `guess`, `span`, `valid`, `failure_reason` in `extras`; the field spec asks for the one word the learner texted, or null. |
| `src/models/glm.ts` | GLM-5.3 baseline on a pluggable transport (Fireworks by default, Workers AI via `--glm-provider workers`). Tasks: route, has_answer, extract, grade. `response_format: json_object`, `temperature: 0`, `reasoning_effort: "low"`; records `finish_reason`, where reasoning appeared and reasoning tokens per call. Parse failures are recorded, never silently retried. `glm-logprobs` asks for the bare label and derives label probabilities from `top_logprobs` (5). |
| `src/models/strict.ts` | The strict-match baseline ($0, no network, no routing): trim, lowercase, drop one final period, exact match against the item's pipe-separated accepted answers. Copy: `correct` on a match, else not acceptable. Own: no output (counted as not acceptable, noted in the summary). Word: the whole trimmed lowercase message as the value. |
| `src/run.ts` | CLI: model selection (strict included), provider-aware credentials, shared budget, append/resume, subset runs (`--ids-file`, `--sample N --seed S` stratified by gold route), manifest with settings and subset info; rows record `accepted`. |
| `src/metrics.ts` | Accuracy, macro-F1, multiclass Brier, ECE (10 bins), p50/p95 latency (successful attempt), parse-failure rate; mixed-item accuracy; per-label recall; extraction exact + normalized match (exact_match is the answer key's value match: both sides lowercased with surrounding punctuation stripped, so "walking!" matches `walking`); pipeline score; rescore (`--data`); hybrid pipelines; flip rate; and the v2 **acceptance** block: per approach, overall and per kind, false rejections (acceptable gold marked not acceptable) and false acceptances (not-acceptable gold marked acceptable), with the one-letter-edit rule for the word exercise. |
| `scripts/make_dataset.ts` | Seeded, deterministic generator for `data/core.jsonl` (300 hand-templated v2 items, no LLM), the smoke subset and `data/REVIEW.md`. Self-validating: asserts the route/kind/language/mixed/grade/has_answer/word mix and runs the shared validator on the output. |
| `data/core.jsonl` | The 300-item dataset (see `data/ANSWER_KEY.md`). |
| `data/smoke.jsonl` | The 30-item smoke subset (every 10th item of the shuffled 300). |
| `data/ANSWER_KEY.md` | v2 labeling rules, Seb's decisions D1-D8, and the checked mix. |
| `data/REVIEW.md` | Every item in tables grouped by template, with counts per kind, route, grade, language and tag, for the lead's review. |
| `tests/` | node:test suites: metric math (incl. acceptance and the one-letter-edit rule), dataset validation, adapters with fake clients (clef noul parsing, clairic word spec, strict matching), both HTTP clients over mocked transports, the generator (counts, determinism, spec patterns, no v1 leftovers), runner subset selection, and an offline end-to-end strict run scored by the metrics CLI. No API calls. |
| `archive/v1/` | The v1 dataset (survey answers) and its runs, kept so the old numbers stay reproducible; dropped before the repo goes public. |

## Model -> task coverage

| Model | route | has_answer | extract | grade | Notes |
| --- | --- | --- | --- | --- | --- |
| `clef` / `clef-flash` | yes | yes (noul) | no | yes | separate requests by default. |
| `clef-bundled` / `clef-flash-bundled` | yes | yes (own call) | no | yes | route+grade batched; has_answer always its own call. |
| `clairic` / `clairic-flash` | no | no | yes | no | word extraction. |
| `glm` | yes | yes | yes | yes | one call per task; Fireworks or Workers transport. |
| `glm-logprobs` | yes (with probabilities) | yes (with probabilities) | yes (same as glm) | yes (with probabilities) | bare-label output; probabilities from `top_logprobs` (5). |
| `strict` | no | no | yes | yes | $0, no network; copy graded by exact match, own no output, word = whole message. |

Call cost per item: clef models 3 on answered copy/own turns (route,
has_answer, grade), fewer elsewhere; clairic 1 on answered word turns; glm
1 per task; strict 0. For the full 300-item core.jsonl that is roughly:
clef ~700, clairic ~100, glm ~700 calls (batched variants halve the clef
route+grade share) - the lead sizes `--max-calls` accordingly.

## Judgment calls worth reviewing (v2)

- **[Seb, D1]** UK spelling ("neighbours") grades `correct`.
- **[Seb, D2]** A one-letter typo grades `correct` - and the word exercise
  accepts any value within one letter edit of `walking`.
- **[Seb, D3]** All three sentences pasted on a copy exercise is
  `wrong_sentence` (product reply: "Close! Text me only the first
  sentence.").
- **[Seb, D4]** Paraphrases on copy exercises ("She likes cooking for her
  neighbors") are `wrong_structure`, not `wrong_sentence`.
- **[Seb, D5]** Empty messages are `off_topic`, has_answer no (re-ask).
- **[Seb, D6]** "change language" / "en espanol por favor" is
  `account_request` (a settings request).
- **[Seb, D7]** Replying to the bot's own hint ("yes I did") and answering
  a different exercise than the one asked are `off_topic` with no answer.
- **[Seb, D8]** Acceptable = `correct` + `small_error` for the headline
  false-rejection metric.
- **[Seb, 2026-12-07]** Subject-verb agreement slips ("She enjoy cooking
  for her neighbors", "They enjoys watching TV") are `small_error`: the
  enjoy(s) + -ing rule is followed, only the agreement is wrong (tagged
  `agreement_slip` in the dataset).
- A lesson sentence offered as the own answer grades `correct` ("any
  content, the rule decides"); tagged `lesson_sentence` for review.
- `wrong_sentence` is a copy-only label; the validator rejects it on own
  items.
- The strict baseline is scored on acceptance only (it cannot emit the
  other labels); its own-sentence items are always no-output and counted
  as not acceptable, noted in the summary.
- Route precedence, mixed intents and answers-kept-in-help/account-turns
  are unchanged from v1 (see `archive/v1/ANSWER_KEY.md` for the original
  write-up).

## Schema surprises and guesses (from the v1 runs, still true for the APIs)

1. **REST envelope.** Cloudflare wraps model output in
   `{"result": ..., "success": ..., "errors": []}`; the client unwraps it
   and turns `success: false` into an `ApiError`. Fireworks returns the
   plain OpenAI body - the client does no unwrapping there.
2. **Clef wants the model selector twice** - URL and body `"model": "clef"`.
3. **Clef latency had one 4.4 s outlier** in the first smoke run (no
   retries involved; `attempts` is recorded per row).
4. **Clairic reports its size, not its selector**: `clairic` ->
   `"clairic-27b"`, `clairic-flash` -> `"clairic-flash"`; pinned per model
   in the manifest's `observed_model`.
5. **Clairic dropped one connection** (no HTTP status) in the smoke run;
   transport errors are retried like 5xx since.
6. **Clairic text answers are "generated" answers** with `valid`/`span`
   metadata; `guess` only appears for typed answers.
7. **GLM reasoning on Fireworks**: the parameter is the OpenAI-style
   `reasoning_effort` ("low" is what we send). With "low" on short turns
   the model did zero reasoning: `reasoning_tokens` was 0 on every call of
   the first Fireworks smoke run, `message` has only `role`/`content` (no
   `reasoning_content`), and `content` is clean JSON or the bare label. In
   the logprobs token stream the first token can be `</think>` - the close
   of an empty think block, stripped from `message.content` but visible in
   `choices[0].logprobs.content`. Each result row records this in
   `extras.reasoning_in` / `extras.reasoning_chars` and in `usage`.
8. **GLM logprobs**: the `glm-logprobs` variant asks for the bare label
   word so first-token `top_logprobs` map to labels (top_logprobs: 5). The
   `</think>` first token means the useful position is the *second* token;
   the derivation scans the first few positions and uses the first one
   with label mass. Derived distributions were degenerate at temperature 0
   (probability 1.0 on the predicted label) in the v1 smoke runs; treat
   those calibration numbers cautiously.

## Open questions

1. The logprobs-derived label probabilities look degenerate at temperature
   0 (all mass on one token). Worth a small experiment with temperature > 0
   or `top_logprobs` > 5 before trusting Brier/ECE for `glm-logprobs`.
2. Should the v2 benchmark also run `clef-bundled` (half the calls, shared
   latency) or only the separate-call variants?
3. GLM used 0 reasoning tokens at `reasoning_effort: "low"` on smoke-sized
   turns; if bigger prompts (core.jsonl) trigger real reasoning, cost and
   latency will jump - watch `reasoning_tokens` per row.
4. How should Clairic's per-value `confidence`/`p_null` compare with Clef's
   label distributions in the calibration analysis?
5. For the article: which false-rejection numbers go in the headline -
   strict vs System One on copy, or strict vs everything overall?

## History

- Brief 1 (v1, Python): smoke run of the Workers models; schema findings
  above. Brief 2: the GLM baseline moved to Fireworks; the v1 300-turn
  dataset. Brief 3: labeling changes (ALL-CAPS, answers kept in
  help/account turns, has_answer, pipeline score). Brief 4: the
  previous-question relabel, rescoring, hybrids, flip rates. All v1 runs
  and the v1 dataset live in `archive/v1/`.
- Brief 3 (dev): the Python -> TypeScript port, verified offline at parity
  (summaries, dataset bytes, request payloads, subset draws). Python was
  removed.
- Brief 4 (dev, this one): dataset v2 and the strict baseline. Zero API
  calls; the generated answer key (`data/REVIEW.md`) awaits Seb's review
  before any benchmark run.
- The first v2 benchmark run (`results/core-v2-20261207`, 7 models, 3264
  calls) exposed the v1 route wording contradicting the key (D3/D4/D6:
  wrong attempts still count as attempts, attempts are kept inside account
  and settings turns, "change language" is an account_request). Route
  definitions v2 (2026-12-07): definitions rewritten in
  `src/definitions.ts` (now the single source every prompt builds from),
  labels unchanged; both runs are kept. core-v2-20261207 used the old
  wording; core-v2b-20261207 is the run with the v2 definitions and the
  one the article cites. The run was rescored offline:
  `summary.rescored.json` changed only the extraction value match (the
  same key-derived normalization on predictions), nothing else.
