# Answer key: dataset v2, the "enjoys + -ing" lesson

Status: generated 2026-12-07 from hand-written templates, seed 20261202, no
LLM involved. Every item is listed for review in `data/REVIEW.md`. The
decisions marked D1-D8 are Seb's, taken on the spec draft of 2026-12-07.

Straight quotes only; no real learner text anywhere.

## The lesson

Audio explains the rule: in English, two verbs cannot sit next to each
other, so the second one takes -ing, with "enjoys" as the first verb. The
text shows three sentences:

1. She enjoys cooking for her neighbors.
2. She enjoys walking to work.
3. She enjoys learning new words.

## Exercise kinds

| kind | bot asks | measured by |
| --- | --- | --- |
| `copy` | "Text me the first (second / third) sentence you see in the text." | grade against that sentence |
| `own` | "Now write your own sentence. What do you enjoy doing?" | grade the rule (enjoy(s) + verb-ing), any content |
| `word` | "Which word comes right after 'enjoys' in the second sentence? Text me one word." | extract the word (`walking`) |

## Grade labels (copy and own)

- `correct`: the target sentence (copy) or a valid enjoy(s) + verb-ing
  sentence (own). Ignores case, spacing and final punctuation. **UK
  spelling is correct (D1) and so is a one-letter typo (D2)**: "She enjoys
  cooking for her neighbours." and "She enjoys walkng to work." are both
  correct. A lesson sentence offered as the own answer is also correct
  (any content, the rule decides).
- `small_error`: a dropped small word or a singular/plural slip with the
  rule still right: "She enjoys cooking for neighbors" (dropped "her"),
  "She enjoys cooking for her neighbor" (plural slip), "I enjoy reading
  book". **[Seb, 2026-12-07] agreement slips are small_error** ("She enjoy
  cooking for her neighbors", "They enjoys watching TV": the enjoy(s) +
  -ing rule is followed, only the subject-verb agreement is wrong; tagged
  `agreement_slip` in the dataset). Spanglish with the rule right ("She
  enjoys cooking for sus vecinos") is a small_error too.
- `wrong_sentence` (copy only): another sentence from the list, **or all
  three pasted (D3)**.
- `wrong_structure`: breaks the enjoy(s) + verb-ing rule ("She enjoys
  cook for her neighbors", "I enjoy to play soccer") **and paraphrases on
  a copy exercise (D4)**: "She likes cooking for her neighbors" is
  wrong_structure, not wrong_sentence.
- `in_spanish`: the answer is in Spanish ("Ella disfruta cocinar para sus
  vecinos").

## The word exercise

`gold_value` is the word the learner gave, lowercased, surrounding
punctuation stripped: "It's WALKING!" -> `walking`, "walkin" -> `walkin`,
"cooking" -> `cooking`. Null when the reply gives no answer. Correctness
is computed in code: a value is acceptable iff it equals `walking` (the
`accepted` field) or is within one letter edit of it (D2). Extraction
accuracy (the value match) applies the same derivation to the model's
prediction, so "walking!" and "WALKING" both match `walking`; acceptance
is reported separately.

## Routes, has_answer, mixed intents

Route definitions v2 (2026-12-07): the first v2 run used v1 wording that
contradicted D3/D4/D6; definitions rewritten to match the key, labels
unchanged. Both runs are kept. core-v2-20261207 used the old wording;
core-v2b-20261207 is the run with the v2 definitions and the one the
article cites. The wording every model now reads lives in
`src/definitions.ts` (the single source of truth); the first v2 run's
rescored summary (`results/core-v2-20261207/summary.rescored.json`)
changed only the extraction value match, because the run itself used the
old prompts.

Same rules as v1, unchanged:

- Routes: answered, confused, needs_help, account_request, off_topic.
  Precedence for mixed intents: needs_help > account_request > answered >
  confused > off_topic; the higher one is `gold_route`, the other
  `secondary_route`.
- `has_answer` gold is derived: yes iff `answered` is the gold route or
  the secondary route.
- Answers are kept inside help and account turns: a needs_help or
  account_request turn whose secondary route is answered still carries its
  grade (copy/own) or value (word).
- An empty message (D5) is `off_topic` with `has_answer` no (the product
  re-asks). "change language" / "en espanol por favor" (D6) is
  `account_request` (a settings request). Replying to the bot's own hint,
  like "yes I did" or "did I include every word?" (D7), and answering a
  different exercise than the one asked (previous_question) are
  `off_topic` with no answer.

## Acceptable (D8)

For the headline metric, **acceptable = correct + small_error**: the
learner got the rule, and feedback can still show the slip. Not
acceptable: wrong_sentence, wrong_structure, in_spanish. For the word
exercise, acceptable is the one-letter-edit rule above.

The strict-match baseline (`strict` model, $0, no network) trims,
lowercases, drops the final period and exact-matches the pipe-separated
`accepted` list: `correct` on a copy match, no output on own sentences
(counted as not acceptable), and the whole trimmed lowercase message as
the word value. It does not route.

## Mix (checked by the generator)

300 turns: copy 150, own 75, word 75. Routes: answered 180, confused 30,
needs_help 30, account_request 29, off_topic 31. Mixed-intent 47.
Grades: correct 92, small_error 25, wrong_sentence 12, wrong_structure
19, in_spanish 20. has_answer: yes 216, no 84. Word answers 48, of which
32 acceptable. Spanish or Spanglish: 91 of 300 (es 64, mixed 27).
