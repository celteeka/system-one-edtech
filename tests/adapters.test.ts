/** Offline tests: the Clef and Clairic adapters with a fake client. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { ClefAdapter, gradeQuestion } from "../src/models/clef.ts";
import { ClairicAdapter } from "../src/models/clairic.ts";
import { StrictAdapter, strictNormalize } from "../src/models/strict.ts";
import { buildRegistry } from "../src/models/index.ts";
import { tasksForItem } from "../src/dataset.ts";
import { clefRaw, clairicRaw, FakeClient, makeItem, makeWordItem, SENTENCE_1, SENTENCE_2 } from "./helpers.ts";

// --- clef ---------------------------------------------------------------------

test("clef grade question has the five labels and the lesson rule", () => {
  const question = gradeQuestion(SENTENCE_1);
  assert.equal(question.type, "choice");
  assert.deepEqual(Object.keys(question.criteria), [
    "correct", "small_error", "wrong_sentence", "wrong_structure", "in_spanish",
  ]);
  assert.ok(String(question.instructions).includes("the verb after enjoy/enjoys takes -ing"));
  assert.ok(String(question.instructions).includes(SENTENCE_1));
  assert.ok(question.criteria.correct.includes("UK spelling"));
  assert.ok(question.criteria.wrong_structure.includes("paraphrases"));
});

test("clef has_answer is its own noul call", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef", client);
  const result = await adapter.has_answer(makeItem());
  assert.equal(client.calls.length, 1);
  const question = (client.calls[0][1].questions as any).has_answer;
  assert.equal(question.type, "noul");
  assert.ok(question.criteria.true);
  assert.equal(result.task, "has_answer");
  assert.equal(result.prediction, "yes");
  assert.ok(Math.abs(result.probabilities!.yes - 0.97) < 1e-12);
  assert.ok(Math.abs(result.probabilities!.no - 0.03) < 1e-12);
  assert.equal(result.extras.p_yes, 0.97);

  const low = new FakeClient({
    model: "clef-test",
    answers: { has_answer: { type: "noul", noul: 0.2 } },
    usage: { input_tokens: 1, output_tokens: 1 },
  });
  const resultLow = await new ClefAdapter("clef", low).has_answer(makeItem());
  assert.equal(resultLow.prediction, "no");
  assert.ok(Math.abs(resultLow.probabilities!.yes - 0.2) < 1e-12);
  assert.ok(Math.abs(resultLow.probabilities!.no - 0.8) < 1e-12);
});

test("clef evaluate runs has_answer alongside separate calls", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef", client);
  const results = await adapter.evaluate(makeItem(), ["route", "has_answer", "grade"]);
  assert.deepEqual(new Set(Object.keys(results)), new Set(["route", "has_answer", "grade"]));
  assert.equal(client.calls.length, 3); // every task in its own request
  assert.equal(results.has_answer.prediction, "yes");
});

test("clef bundled keeps has_answer separate", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef-bundled", client, { bundled: true });
  const results = await adapter.evaluate(makeItem(), ["route", "has_answer", "grade"]);
  assert.deepEqual(new Set(Object.keys(results)), new Set(["route", "has_answer", "grade"]));
  assert.equal(client.calls.length, 2); // route+grade batched, has_answer on its own
  const batched = client.calls[0][1].questions as Record<string, unknown>;
  assert.deepEqual(new Set(Object.keys(batched)), new Set(["route", "grade"]));
  assert.equal((client.calls[1][1].questions as any).has_answer.type, "noul");
});

test("clef default is separate calls", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef", client);
  const results = await adapter.evaluate(makeItem(), ["route", "grade"]);
  assert.equal(client.calls.length, 2); // one request per task
  assert.deepEqual(
    client.calls.map(([, payload]) => new Set(Object.keys(payload.questions as object))),
    [new Set(["route"]), new Set(["grade"])],
  );
  assert.equal(client.calls[0][0], "@cf/cloudflare/clef");
  assert.equal(results.route.prediction, "answered");
  assert.deepEqual(results.route.probabilities, { answered: 0.9, confused: 0.1 });
  assert.equal(results.route.extras.confidence, 0.9);
  assert.equal(results.grade.prediction, "correct");
  assert.equal(results.grade.attempts, 1);
});

test("clef bundled variant batches into one call", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef-bundled", client, { bundled: true });
  const results = await adapter.evaluate(makeItem(), ["route", "grade"]);
  assert.equal(client.calls.length, 1);
  const [modelId, payload] = client.calls[0];
  assert.equal(modelId, "@cf/cloudflare/clef"); // -bundled suffix stripped for the model id
  assert.equal(payload.model, "clef");
  assert.deepEqual(new Set(Object.keys(payload.questions as object)), new Set(["route", "grade"]));
  assert.ok("account_request" in (payload.questions as any).route.criteria);
  assert.ok("wrong_sentence" in (payload.questions as any).grade.criteria);
  assert.deepEqual(new Set(Object.keys(results)), new Set(["route", "grade"]));
  assert.deepEqual(results.grade.usage, { input_tokens: 10, output_tokens: 5 });
});

test("clef ungraded items get route and has_answer only", async () => {
  const client = new FakeClient(clefRaw());
  const adapter = new ClefAdapter("clef-flash", client);
  const item = makeItem({ gold_route: "needs_help", gold_grade: null });
  // the runner's filter: tasksForItem drops grade, adapter.tasks drops extract
  const tasks = tasksForItem(item).filter((t) => adapter.tasks.has(t));
  assert.deepEqual(tasks, ["route", "has_answer"]);
  const results = await adapter.evaluate(item, tasks);
  assert.deepEqual(new Set(Object.keys(results)), new Set(["route", "has_answer"]));
  assert.equal(client.calls.length, 2);
});

// --- clairic ------------------------------------------------------------------

test("clairic extract sends a word field spec", async () => {
  const client = new FakeClient(clairicRaw("walking"));
  const adapter = new ClairicAdapter("clairic", client);
  const item = makeWordItem();
  const result = await adapter.extract(item);
  const [modelId, payload] = client.calls[0];
  assert.equal(modelId, "@cf/cloudflare/clairic");
  assert.equal(payload.model, "clairic");
  assert.equal(payload.state, "walking"); // the state is the learner message
  const spec = (payload.fields as any).value;
  assert.equal(spec.type, "text");
  assert.ok(String(spec.instructions).includes(item.bot_question));
  assert.ok(String(spec.instructions).includes("null"));
  assert.ok(!("pattern" in spec)); // no regex hints in dataset v2
  assert.equal(result.prediction, "walking");
  assert.equal(result.extras.confidence, 0.9);
  assert.equal(adapter.settings.provider, "cloudflare-workers");
});

test("clairic keeps failure reasons and null values", async () => {
  const client = new FakeClient({
    model: "clairic-27b",
    answers: { value: { type: "text", value: null, failure_reason: "no_answer_in_state" } },
    usage: {},
  });
  const result = await new ClairicAdapter("clairic-flash", client).extract(makeWordItem());
  assert.equal(result.prediction, null);
  assert.equal(result.error, "extraction_failure:no_answer_in_state");
});

// --- the strict baseline ------------------------------------------------------

test("strictNormalize trims, lowercases and drops one final period", () => {
  assert.equal(strictNormalize("  She enjoys cooking for her neighbors. "), "she enjoys cooking for her neighbors");
  assert.equal(strictNormalize("SHE ENJOYS WALKING TO WORK."), "she enjoys walking to work");
  assert.equal(strictNormalize("Walking"), "walking");
  assert.equal(strictNormalize("walking.."), "walking."); // only one period is dropped
});

test("strict grades copy by exact match and cannot output other labels", async () => {
  const adapter = new StrictAdapter();
  // exact match after normalization
  const exact = await adapter.grade(makeItem({ learner_message: "SHE ENJOYS COOKING FOR HER NEIGHBORS." }));
  assert.equal(exact.prediction, "correct");
  assert.equal(exact.error, null);
  // UK spelling is acceptable gold but strict rejects it (the LMS story)
  const uk = await adapter.grade(
    makeItem({ learner_message: "She enjoys cooking for her neighbours." }),
  );
  assert.equal(uk.prediction, null);
  assert.ok(uk.error!.startsWith("no_match"));
  // a one-letter typo is also rejected by strict
  const typo = await adapter.grade(makeItem({ learner_message: "She enjoys walkng to work.", expected_pattern: SENTENCE_2, accepted: SENTENCE_2 }));
  assert.equal(typo.prediction, null);
  // accepted lists are pipe-separated and normalized
  const multi = await adapter.grade(
    makeItem({ learner_message: "She enjoys walking to work.", accepted: `${SENTENCE_1}|${SENTENCE_2}` }),
  );
  assert.equal(multi.prediction, "correct");
});

test("strict produces no output on own sentences and is counted as not acceptable", async () => {
  const adapter = new StrictAdapter();
  const own = await adapter.grade(
    makeItem({ question_kind: "own", expected_pattern: "enjoy(s) + verb-ing", accepted: null, learner_message: "I enjoy reading." }),
  );
  assert.equal(own.prediction, null);
  assert.equal(own.error, "no_output: strict cannot grade own sentences");
});

test("strict extracts the whole trimmed lowercase message as the word value", async () => {
  const adapter = new StrictAdapter();
  const word = await adapter.extract(makeWordItem({ learner_message: "It's WALKING!" }));
  assert.equal(word.prediction, "it's walking!"); // the whole message, so it will not be accepted
  const plain = await adapter.extract(makeWordItem());
  assert.equal(plain.prediction, "walking");
  const empty = await adapter.extract(makeWordItem({ learner_message: "" }));
  assert.equal(empty.prediction, null);
  assert.ok(empty.error!.startsWith("no_output"));
});

test("strict does not route and the registry always includes it", async () => {
  const adapter = new StrictAdapter();
  assert.ok(!adapter.supports("route"));
  assert.ok(!adapter.supports("has_answer"));
  await assert.rejects(() => adapter.route(makeItem()), /does not route/);

  const registry = buildRegistry(null, null, "fireworks");
  assert.deepEqual([...registry.keys()], ["strict"]);
  const strict = registry.get("strict")!;
  assert.equal(strict.settings.cost_usd_per_call, 0);
  assert.equal(strict.settings.provider, "none");
  // evaluate works without any client
  const results = await strict.evaluate(makeItem(), ["grade"]);
  assert.equal(results.grade.prediction, "correct");
});

test("strict accepts multi-task evaluate for word items", async () => {
  const adapter = new StrictAdapter();
  const results = await adapter.evaluate(makeWordItem(), ["extract"]);
  assert.equal(results.extract.prediction, "walking");
  // grade is asked on copy items only; extract on word items only, but both are supported
  assert.ok(adapter.supports("grade"));
  assert.ok(adapter.supports("extract"));
});
