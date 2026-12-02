# Dev brief 3: Seb's labeling decisions

Same rules as before (no git writes, no secrets in output, offline tests green, new tests for new behavior). Make **no API calls**; the lead runs the benchmark.

1. **ALL CAPS with intact structure is `correct`** ("I AM A TEACHER", "I LIVE IN SAN MATEO"). Update the generator, ANSWER_KEY.md (note: in a real product this is a course/account-level setting; the benchmark uses "correct"), and regenerate.

2. **Filler stays `off_topic`** (no change). Add to ANSWER_KEY.md that the product response is a gentle re-ask, not a "wrong" verdict.

3. **Answers inside help/account turns are kept.** Seb's product flow: route to support or the account flow first, but still store the answer ("Ok. I will take Bogotá as your answer and send you to support").
   - `gold_grade` (lesson) and `gold_value` (survey) are filled whenever the message contains an answer, i.e. `gold_route == "answered"` **or** `secondary_route == "answered"`. Null otherwise.
   - New decision task **`has_answer`** (`yes`/`no`): "Does the learner's message contain an answer to the bot's question?" Gold is derived: `yes` iff `answered` is the gold route or the secondary route. Note: `previous_question` items are `answered` by route but give the wrong field → `has_answer` gold `yes` for routing consistency; leave their value/grade as today (null value; `wrong_structure` grade) and document it.
   - Clef/clef-flash ask `has_answer` as its own call; GLM gets the equivalent prompt. Add it to the metrics (accuracy, macro-F1, Brier/ECE where probabilities exist), with a breakdown on `mixed` items.
   - Runner: extract and grade still run on every item with a non-null gold (so they are measured independently of routing errors). Also report an **end-to-end pipeline** score: route → (if has_answer) extract/grade, counting a turn correct only if every step it needs is correct.

4. Regenerate `data/core.jsonl`, update `data/smoke.jsonl`, print the summary table.

When done, end your final message with the exact line: `DEV-3-DONE`
