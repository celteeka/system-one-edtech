/** Offline tests: the GLM adapter with a fake client. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { GLMAdapter, FIREWORKS_MODEL_ID, WORKERS_MODEL_ID, labelProbabilitiesFromLogprobs, parseJsonObject } from "../src/models/glm.ts";
import { LABELS } from "../src/tasks.ts";
import { chatRaw, FakeClient, makeItem, makeWordItem, OWN_Q, SENTENCE_1 } from "./helpers.ts";

test("glm route asks for a JSON object at low reasoning effort", async () => {
  const client = new FakeClient(chatRaw('{"label": "account_request"}'));
  const adapter = new GLMAdapter(client);
  const result = await adapter.route(makeItem());
  const [modelId, payload] = client.calls[0];
  assert.equal(modelId, FIREWORKS_MODEL_ID);
  assert.deepEqual(payload.response_format, { type: "json_object" });
  assert.equal(payload.temperature, 0);
  assert.equal(payload.reasoning_effort, "low");
  const user = (payload.messages as any[])[1].content as string;
  assert.ok(user.includes("account_request"));
  assert.equal(result.prediction, "account_request");
  assert.equal(result.probabilities, null);
  assert.equal(result.latency_ms, 12.5);
  assert.equal(result.total_latency_ms, 12.5);
  assert.equal(result.extras.reasoning_in, null); // fake response has no reasoning
  assert.equal(adapter.settings.reasoning_effort, "low");
  assert.equal(adapter.settings.provider, "fireworks");
});

test("glm records where the reasoning appeared", async () => {
  const raw = chatRaw('{"label": "answered"}') as any;
  raw.choices[0].message.reasoning_content = "thinking about the label...";
  const adapter = new GLMAdapter(new FakeClient(raw));
  const result = await adapter.route(makeItem());
  assert.equal(result.extras.reasoning_in, "reasoning_content");
  assert.equal(result.extras.reasoning_chars, "thinking about the label...".length);

  const rawInline = chatRaw("<think> hmm </think>{\"label\": \"answered\"}");
  const adapter2 = new GLMAdapter(new FakeClient(rawInline));
  const result2 = await adapter2.route(makeItem());
  assert.equal(result2.extras.reasoning_in, "content");
});

test("glm has_answer prompt rules out earlier questions", async () => {
  const client = new FakeClient(chatRaw('{"label": "yes"}'));
  const adapter = new GLMAdapter(client);
  const item = makeItem({
    gold_route: "needs_help", secondary_route: "answered", gold_grade: "correct",
    learner_message: "She enjoys cooking for her neighbors but the audio isn't working",
    tags: ["mixed"],
  });
  const result = await adapter.has_answer(item);
  const user = (client.calls[0][1].messages as any[])[1].content as string;
  assert.ok(user.includes("does not count")); // answers to earlier questions don't count
  assert.ok(user.includes(item.learner_message));
  assert.equal(result.task, "has_answer");
  assert.equal(result.prediction, "yes");

  const clientNo = new FakeClient(chatRaw('{"label": "no"}'));
  const resultNo = await new GLMAdapter(clientNo).has_answer(
    makeItem({ gold_route: "off_topic", gold_grade: null }),
  );
  assert.equal(resultNo.prediction, "no");
});

test("glm logprobs variant answers a bare word with probabilities", async () => {
  const logprobs = {
    content: [
      { token: "</think>", logprob: -0.002, top_logprobs: [
        { token: "</think>", logprob: -0.002 },
        { token: "yes", logprob: -7.0 },
      ] },
      { token: "yes", logprob: -0.0, top_logprobs: [
        { token: "yes", logprob: -0.0 },
        { token: "no", logprob: -9.0 },
      ] },
    ],
  };
  const client = new FakeClient(chatRaw("yes", "glm-test", logprobs));
  const adapter = new GLMAdapter(client, { name: "glm-logprobs", use_logprobs: true });
  const result = await adapter.has_answer(makeItem());
  assert.equal(result.prediction, "yes");
  assert.ok(result.probabilities !== null);
  assert.ok(result.probabilities!.yes > 0.99);
});

test("glm grade prompt carries the lesson rule and the expected answer", async () => {
  const client = new FakeClient(chatRaw('{"label": "correct"}'));
  const adapter = new GLMAdapter(client);
  const result = await adapter.grade(makeItem());
  assert.equal(result.prediction, "correct");
  const user = (client.calls[0][1].messages as any[])[1].content as string;
  assert.ok(user.includes("Expected answer: \"She enjoys cooking for her neighbors.\""));
  assert.ok(user.includes("the verb after enjoy/enjoys takes -ing"));
  assert.ok(user.includes("wrong_sentence"));
});

test("glm extract prompt is about the exercise question", async () => {
  const client = new FakeClient(chatRaw('{"value": "walking"}'));
  const adapter = new GLMAdapter(client);
  const item = makeWordItem();
  const result = await adapter.extract(item);
  assert.equal(result.prediction, "walking");
  const user = (client.calls[0][1].messages as any[])[1].content as string;
  assert.ok(user.includes("Exercise question:"));
  assert.ok(user.includes(item.bot_question));
});

test("glm grade requires a gold grade", async () => {
  const adapter = new GLMAdapter(new FakeClient(chatRaw("{}")));
  await assert.rejects(
    () => adapter.grade(makeItem({ gold_route: "needs_help", gold_grade: null })),
    /gold_grade/,
  );
});

test("glm parse failures are recorded, never silently retried", async () => {
  const adapter = new GLMAdapter(new FakeClient(chatRaw("I will not use JSON, sorry")));
  const result = await adapter.route(makeItem());
  assert.equal(result.prediction, null);
  assert.ok(result.error!.startsWith("parse_failure"));
  assert.equal((adapter.client as unknown as FakeClient).calls.length, 1); // no silent retry

  const adapter2 = new GLMAdapter(new FakeClient(chatRaw('{"label": "banana"}')));
  const result2 = await adapter2.route(makeItem());
  assert.equal(result2.prediction, null);
  assert.ok(result2.error!.startsWith("invalid_label"));

  const adapter3 = new GLMAdapter(new FakeClient(chatRaw('{"value": 5}')));
  const item3 = makeWordItem();
  const result3 = await adapter3.extract(item3);
  assert.equal(result3.prediction, "5"); // str(value) like Python
});

test("glm logprobs variant sends a bare-label prompt", async () => {
  const logprobs = {
    content: [
      {
        token: "answered", logprob: -0.02, top_logprobs: [
          { token: "answered", logprob: -0.02 },
          { token: "confused", logprob: -4.0 },
          { token: "needs_help", logprob: -5.0 },
          { token: "off_topic", logprob: -6.0 },
        ],
      },
    ],
  };
  const client = new FakeClient(chatRaw("answered", "glm-test", logprobs));
  const adapter = new GLMAdapter(client, { name: "glm-logprobs", use_logprobs: true });
  const result = await adapter.route(makeItem());
  const [modelId, payload] = client.calls[0];
  assert.equal(payload.logprobs, true);
  assert.equal(payload.top_logprobs, 5);
  assert.ok(!("response_format" in payload));
  const system = (payload.messages as any[])[0].content as string;
  assert.ok(system.includes("label word only"));
  assert.equal(result.prediction, "answered");
  assert.ok(result.probabilities !== null);
  assert.ok(result.probabilities!.answered > 0.95);
  assert.equal(adapter.settings.logprobs, true);
  assert.equal(adapter.settings.response_format, null);
});

test("glm provider is pluggable", async () => {
  const client = new FakeClient(chatRaw('{"label": "answered"}', WORKERS_MODEL_ID));
  const adapter = new GLMAdapter(client, { name: "glm", model_id: WORKERS_MODEL_ID, provider: "workers" });
  const result = await adapter.route(makeItem());
  assert.equal(client.calls[0][0], WORKERS_MODEL_ID);
  assert.equal(result.model_id, WORKERS_MODEL_ID);
  assert.equal(adapter.settings.provider, "workers");
});

// --- glm helpers --------------------------------------------------------------

test("parse_json_object tolerates surrounding prose", () => {
  assert.deepEqual(parseJsonObject('Sure! {"label": "answered"}'), { label: "answered" });
  assert.deepEqual(parseJsonObject('{"value": null}'), { value: null });
  assert.throws(() => parseJsonObject("no braces at all"));
  assert.throws(() => parseJsonObject('["not", "an", "object"]'), /not an object|JSON/);
});

test("label probabilities from logprobs", () => {
  const content = [
    {
      token: "ans",
      logprob: -0.1,
      top_logprobs: [
        { token: "account_request", logprob: -0.05 },
        { token: "confused", logprob: -3.0 },
        { token: "needs_help", logprob: -5.0 },
        { token: "off_topic", logprob: -6.0 },
      ],
    },
  ];
  const probs = labelProbabilitiesFromLogprobs(content, LABELS.route);
  assert.ok(probs !== null);
  const total = Object.values(probs).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1.0) < 1e-12);
  assert.ok(probs.account_request > 0.9);
  assert.equal(labelProbabilitiesFromLogprobs([], LABELS.route), null);
});

test("glm grade prompt on an own item shows the rule, not a sentence", async () => {
  const client = new FakeClient(chatRaw('{"label": "correct"}'));
  const adapter = new GLMAdapter(client);
  const own = makeItem({
    question_kind: "own", bot_question: OWN_Q,
    expected_pattern: "enjoy(s) + verb-ing, any content (the learner's own sentence)",
    learner_message: "I enjoy reading.", accepted: null,
  });
  await adapter.grade(own);
  const user = (client.calls[0][1].messages as any[])[1].content as string;
  assert.ok(user.includes('Expected answer: "enjoy(s) + verb-ing'));
  assert.ok(!user.includes(SENTENCE_1));
});
