/** Offline tests: HTTP clients through mocked transports. No real calls. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  BudgetExceeded,
  CallBudget,
  FireworksClient,
  WorkersAIClient,
} from "../src/client.ts";
import { FIREWORKS_MODEL_ID } from "../src/models/glm.ts";

const noSleep = async (_seconds: number): Promise<void> => {};

test("fireworks client success", async () => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const transport = async (url: string, init: any) => {
    seen.push({ url, headers: init.headers });
    return new Response(
      JSON.stringify({
        id: "resp-1",
        model: FIREWORKS_MODEL_ID,
        choices: [{ message: { content: "hi" }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
          completion_tokens_details: { reasoning_tokens: 2 },
        },
      }),
      { status: 200 },
    );
  };
  const client = new FireworksClient("test-key", { transport, sleep: noSleep, max_retries: 0 });
  const result = await client.run(FIREWORKS_MODEL_ID, { messages: [] });
  assert.equal(seen[0].url, "https://api.fireworks.ai/inference/v1/chat/completions");
  assert.ok(seen[0].headers.Authorization.startsWith("Bearer "));
  assert.equal(result.attempts, 1);
  assert.equal(result.raw.model, FIREWORKS_MODEL_ID); // no envelope to unwrap
  assert.equal((result.usage as any).prompt_tokens, 10);
  assert.equal((result.usage as any).completion_tokens_details.reasoning_tokens, 2);
  assert.ok(0 <= result.latency_ms && result.latency_ms <= result.total_latency_ms);
});

test("fireworks client retries 429 then succeeds", async () => {
  let calls = 0;
  const transport = async () => {
    calls += 1;
    if (calls === 1) return new Response("rate limited", { status: 429 });
    return new Response(JSON.stringify({ choices: [], usage: {} }), { status: 200 });
  };  const client = new FireworksClient("test-key", { transport, sleep: noSleep, max_retries: 2 });
  const result = await client.run(FIREWORKS_MODEL_ID, {});
  assert.equal(calls, 2);
  assert.equal(result.attempts, 2);
  assert.ok(result.total_latency_ms >= result.latency_ms);
});

test("the call budget is shared across providers", async () => {
  const budget = new CallBudget(3);
  const okTransport = async () =>
    new Response(JSON.stringify({ choices: [], usage: {} }), { status: 200 });
  const workers = new WorkersAIClient("acct", "tok", {
    budget, transport: okTransport, sleep: noSleep, max_retries: 0,
  });
  const fireworks = new FireworksClient("fw-key", {
    budget, transport: okTransport, sleep: noSleep, max_retries: 0,
  });
  await workers.run("@cf/cloudflare/clef", {});
  await fireworks.run(FIREWORKS_MODEL_ID, {});
  await workers.run("@cf/cloudflare/clairic", {});
  assert.equal(budget.calls_made, 3);
  await assert.rejects(() => fireworks.run(FIREWORKS_MODEL_ID, {}), BudgetExceeded);
  assert.equal(budget.calls_made, 3); // refused attempts are not counted
});

test("client error bodies are truncated and retry exhaustion raises", async () => {
  const transport = async () => new Response("x".repeat(2000), { status: 500 });
  const client = new FireworksClient("test-key", { transport, sleep: noSleep, max_retries: 1 });
  await assert.rejects(
    () => client.run(FIREWORKS_MODEL_ID, {}),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status_code, 500);
      assert.ok(err.body.length <= 500);
      assert.ok(!err.message.includes("Bearer")); // no headers in errors
      return true;
    },
  );
});

test("workers client unwraps the envelope", async () => {
  const ok = async () =>
    new Response(
      JSON.stringify({
        result: { model: "clef", answers: {}, usage: { input_tokens: 1 } },
        success: true,
        errors: [],
      }),
      { status: 200 },
    );
  const failed = async () =>
    new Response(
      JSON.stringify({ result: null, success: false, errors: [{ code: 123 }] }),
      { status: 200 },
    );
  const client = new WorkersAIClient("acct", "tok", { transport: ok, sleep: noSleep, max_retries: 0 });
  const result = await client.run("@cf/cloudflare/clef", {});
  assert.deepEqual(result.raw, { model: "clef", answers: {}, usage: { input_tokens: 1 } });
  assert.deepEqual(result.usage, { input_tokens: 1 });

  const failing = new WorkersAIClient("acct", "tok", { transport: failed, sleep: noSleep, max_retries: 0 });
  await assert.rejects(() => failing.run("@cf/cloudflare/clef", {}), /123/);
});
