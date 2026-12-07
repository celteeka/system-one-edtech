/** Offline tests: the Clef and Clairic adapters with a fake client. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { ClefAdapter } from "../src/models/clef.ts";
import { ClairicAdapter, normalizeZipMessage } from "../src/models/clairic.ts";
import { tasksForItem } from "../src/dataset.ts";
import { clefRaw, clairicRaw, FakeClient, makeItem, zipItem } from "./helpers.ts";

// --- clairic ------------------------------------------------------------------

test("normalize_zip_message", () => {
  // spaced and dashed digit groups collapse
  assert.equal(normalizeZipMessage("94 402"), "94402");
  assert.equal(normalizeZipMessage("021 34"), "02134");
  assert.equal(normalizeZipMessage("94  402"), "94402");
  assert.equal(normalizeZipMessage("944-02"), "94402");
  // English spelled digits, mixed case, "oh" as zero
  assert.equal(normalizeZipMessage("nine four four zero two"), "94402");
  assert.equal(normalizeZipMessage("seven eight seven oh one"), "78701");
  assert.equal(normalizeZipMessage("Nine Four Four Zero Two"), "94402");
  // Spanish spelled digits
  assert.equal(normalizeZipMessage("nueve cuatro cero dos uno"), "94021");
  // digits inside a sentence: only the digit-group separators collapse
  assert.equal(normalizeZipMessage("my zip is 94 402 i think"), "my zip is 94402 i think");
  // words containing digit words are untouched
  assert.equal(normalizeZipMessage("someone won once"), "someone won once");
  // names and non-zip text unchanged
  assert.equal(normalizeZipMessage("Call me Ben"), "Call me Ben");
  assert.equal(normalizeZipMessage("It's 94402"), "It's 94402");
});

test("clairic-norm preprocesses only zip questions", async () => {
  const client = new FakeClient(clairicRaw("94402"));
  const adapter = new ClairicAdapter("clairic-norm", client, { normalize_zip: true });
  const result = await adapter.extract(zipItem());
  const [modelId, payload] = client.calls[0];
  assert.equal(modelId, "@cf/cloudflare/clairic"); // -norm suffix stripped
  assert.equal(payload.state, "It's 94402"); // "94 402" collapsed
  assert.equal(result.prediction, "94402");
  assert.equal(result.extras.preprocessed_message, "It's 94402");
  assert.equal(adapter.settings.normalize_zip, true);

  // spelled digits are mapped too
  const spoken = new FakeClient(clairicRaw("94402"));
  await new ClairicAdapter("clairic-flash-norm", spoken, { normalize_zip: true }).extract(
    zipItem({ learner_message: "nine four four zero two" }),
  );
  assert.equal(spoken.calls[0][1].state, "94402");

  // name questions are untouched, and no preprocessed extra is recorded
  const nameClient = new FakeClient(clairicRaw("Ben"));
  const nameAdapter = new ClairicAdapter("clairic-norm", nameClient, { normalize_zip: true });
  const nameItem = makeItem({
    question_kind: "survey", expected_pattern: null, gold_grade: null, gold_value: "Ben",
    bot_question: "What's your name?", learner_message: "Call me Ben",
  });
  const nameResult = await nameAdapter.extract(nameItem);
  assert.equal(nameClient.calls[0][1].state, "Call me Ben");
  assert.ok(!("preprocessed_message" in nameResult.extras));

  // the base variant does not preprocess zip questions
  const baseClient = new FakeClient(clairicRaw("94 402"));
  await new ClairicAdapter("clairic", baseClient).extract(zipItem());
  assert.equal(baseClient.calls[0][1].state, "It's 94 402");
});

// --- clef ---------------------------------------------------------------------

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
  assert.deepEqual(new Set(Object.keys(results)), new Set(["route", "grade"]));
  assert.deepEqual(results.grade.usage, { input_tokens: 10, output_tokens: 5 });
});

test("clef ungraded lesson items get route and has_answer", async () => {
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
