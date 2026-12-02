# Dev brief 4: relabel, rescore, hybrid score, two side-test variants

Same rules (no git writes, no secrets in output, offline tests green with new tests). **No API calls**: the lead runs them.

## 1. Relabel `previous_question` (Seb's decision)

An answer to the previous question is **not** an answer to this one: `gold_route: off_topic`, `has_answer: no`, `gold_value: null`, `gold_grade: null`. Product note for ANSWER_KEY.md: off-topic turns go to a "learner flow" router (re-ask the question, or move on to the next). Also note that this label was changed after the first full run, when all four routing models (Clef, Clef-flash, GLM, GLM-logprobs) labeled these items off_topic; the original rule is kept in git history. Regenerate `data/core.jsonl` (same seed) and update smoke.

## 2. Rescore without new calls

`src/metrics.py --results <dir> --data data/core.jsonl`: re-derive gold for every row from the current dataset (route, has_answer, value, grade), drop extract/grade rows whose gold became null, then compute as before. Without `--data`, behave as today. Test it.

## 3. Hybrid pipeline score

Add a `--hybrid` spec to metrics, e.g. `route=clef,has_answer=clef,grade=glm,extract=clairic`: build per-item virtual rows from the named models' rows for each step and score with the existing pipeline logic. Print it as a separate table row. Default specs to print: `clef+glm-grade` (route/has_answer clef, grade glm, extract clairic) and `clef+glm-grade+glm-extract` (same with extract glm).

## 4. Side-test variants

- `clairic-norm` / `clairic-flash-norm`: preprocess the learner message for zip questions only: collapse spaces/dashes between digit groups ("94 402" → "94402", "021 34" → "02134") and map spelled digits in English and Spanish ("nine four four zero two", "seven eight seven oh one", "nueve cuatro…") to digits, then call Clairic as usual. Record the preprocessed text in `extras`. Pure function, well tested.
- Subset support for the runner: `--ids-file` (one item id per line) or `--sample N --seed S` (stratified by gold route), so the lead can run `clef-bundled` / `clef-flash-bundled` on 60 items. Metrics then compare bundled vs separate on the same items (flip rate: share of items where the label differs).

When done, end your final message with the exact line: `DEV-4-DONE`
