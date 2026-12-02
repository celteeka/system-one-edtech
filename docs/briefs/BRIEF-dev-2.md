# Dev brief 2: Fireworks baseline, task fixes, the 300-turn dataset

Same rules as brief 1: no git writes (the lead reviews and commits); never print, log or commit secret values; `.env` is read only through `src/config.py`; keep the offline tests green and add tests for everything new. Stop and report when done; do **not** run the full benchmark.

## 1. GLM-5.3 baseline on Fireworks

The Cloudflare account is on Workers Free (GLM returns 403). The baseline now runs on Fireworks:
- Endpoint: `https://api.fireworks.ai/inference/v1/chat/completions` (OpenAI-compatible), model `accounts/fireworks/models/glm-5p3`, auth `Authorization: Bearer $FIREWORKS_API_KEY` (already in `.env`).
- Add a `FireworksClient` (or generalize `WorkersAIClient`) with the same retry, budget (`--max-calls`) and `CallResult` behavior. Error bodies stay truncated; never include headers in errors.
- Point the `glm` and `glm-logprobs` adapters at it. Keep `json_object` for `glm`; leave a TODO where reasoning effort is set: the researcher is confirming Fireworks' parameter name. Until then send no reasoning parameter and record in results which settings were used.
- Record `usage` (prompt, completion, reasoning tokens if reported) per call so cost can be computed.
- Hold lifted (Seb's decision). Smoke: run `glm` and `glm-logprobs` on `data/smoke.jsonl` only, max 20 Fireworks calls total. Send `reasoning_effort: "low"`; for `glm-logprobs` use `logprobs: true, top_logprobs: 5`. Record `finish_reason`, whether reasoning came back in `reasoning_content` or `content`, and `usage.completion_tokens_details.reasoning_tokens`. Keep the transport pluggable.

## 2. Task changes

- **New route label `account_request`:** progress, certificates, account or platform questions ("what is my progress", "where can I get my certificates", "¿dónde está mi certificado?"). Route labels become: `answered`, `confused`, `needs_help`, `account_request`, `off_topic`. Update `src/tasks.py`, all prompts/questions and the GLM instructions.
- **Mixed intents:** the gold route follows a precedence: `needs_help` > `account_request` > `answered` > `confused` > `off_topic`. Items with two intents get tag `mixed` and a `secondary_route` field. Metrics report accuracy on `mixed` items separately.
- **Grade is N/A for non-answers:** lesson items whose gold route is not `answered` have `gold_grade: null`. Grading runs only on items with a non-null gold grade (grading metrics computed on those only). Fix `data/smoke.jsonl` accordingly.
- **Separate Clef calls:** `clef` and `clef-flash` ask route and grade in separate requests by default. Keep the current bundled behavior as variants `clef-bundled` / `clef-flash-bundled`.
- **Latency:** record per-attempt latency; the metrics use the latency of the successful attempt. Keep total-with-retries as a separate field.

## 3. Dataset: `data/core.jsonl`, 300 items

150 survey (≈75 name, ≈75 zip code) and 150 lesson items (several lesson questions, each with an expected pattern, e.g. "Where do you live?" → "I live in <city>", "What do you do?" → "I am a <job>", "How old are you?" → "I am <n> years old"). Build it with a **seeded, deterministic script** `scripts/make_dataset.py` from hand-written templates and slot values. Do not use an LLM to write the learner messages (it would bias the test toward the generative baseline).

Route mix across all 300: roughly 60% answered, 10% confused, 10% needs_help, 10% account_request, 10% off_topic, with ~15% of items mixed-intent. About a third of messages in Spanish or code-switched.

Patterns Seb confirmed from 10+ years of real learner chat (each must appear in several items, tagged):
- `spanglish`: "me llamo Ben, I live en San Mateo"
- `caps_nopunct`: "BEN", "i live san mateo"
- `filler`: "ok", "si", "?", "👍" (usually not an answer)
- `previous_question`: answers the question before (gives the name when asked the zip)
- `voice_to_text`: "I leave in San Mateo"
- `mixed`: "Ben. but the audio isn't working"
- `zip_format`: "94 402", "my zip is 94402 i think", leading zeros "02134" (gold value keeps the zero, as a string)
- `account_request`: "what is my progress", "where can I get my certificates", Spanish versions, and combinations with answers ("Ben, y donde veo mi progreso?")
- plus clean baselines: "My name is Ben", "I'm Ben", "Call me Ben", "Thanks for asking, my name is Ben"

Each item: `id`, `question_kind`, `bot_question`, `expected_pattern` (lesson), `learner_message`, `language` (`en`/`es`/`mixed`), `gold_route`, `secondary_route` (or null), `gold_value` (survey; null when not given), `gold_grade` (lesson; null when not an answer), `tags`.

Also write `data/ANSWER_KEY.md`: the labeling rules (precedence, what counts as `small_error` vs `wrong_structure`, when `gold_value` is null, ambiguous zips), so a reviewer can check items. Print a summary table (counts per route, kind, language, tag) when the script runs. The lead will review a sample before anything runs against the APIs.

When done, end your final message with the exact line: `DEV-2-DONE`
