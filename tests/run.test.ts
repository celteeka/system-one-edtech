/** Offline tests: the runner's subset selection. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { selectItems } from "../src/run.ts";
import { makeItem } from "./helpers.ts";

test("select_items by ids keeps dataset order", () => {
  const items = Array.from({ length: 6 }, (_, n) =>
    makeItem({ id: `i${n}`, gold_route: n % 2 ? "answered" : "off_topic" }),
  );
  const selected = selectItems(items, { ids: ["i3", "i1"] });
  assert.deepEqual(selected.map((item) => item.id), ["i1", "i3"]); // dataset order
  assert.throws(() => selectItems(items, { ids: ["i1", "nope"] }), /unknown item ids/);
});

test("select_items stratified sample", () => {
  const items = [
    ...Array.from({ length: 167 }, (_, n) => makeItem({ id: `a${String(n).padStart(2, "0")}`, gold_route: "answered" })),
    ...Array.from({ length: 43 }, (_, n) => makeItem({ id: `o${String(n).padStart(2, "0")}`, gold_route: "off_topic" })),
    ...Array.from({ length: 30 }, (_, n) => makeItem({ id: `c${String(n).padStart(2, "0")}`, gold_route: "confused" })),
  ];
  const sampled = selectItems(items, { sampleN: 60, seed: 7 });
  assert.equal(sampled.length, 60);
  assert.equal(new Set(sampled.map((item) => item.id)).size, 60);
  // deterministic
  assert.deepEqual(
    selectItems(items, { sampleN: 60, seed: 7 }).map((item) => item.id),
    sampled.map((item) => item.id),
  );
  // stratified proportions mirror the dataset (largest-remainder allocation):
  // floors are 41/10/7 (sum 58); the two .75 remainders go to answered and off_topic
  const routes = new Map<string, number>();
  for (const item of sampled) routes.set(item.gold_route, (routes.get(item.gold_route) ?? 0) + 1);
  assert.equal(routes.get("answered"), 42);
  assert.equal(routes.get("off_topic"), 11);
  assert.equal(routes.get("confused"), 7);
  assert.throws(() => selectItems(items, { sampleN: 241 }), /exceeds/);
  assert.throws(() => selectItems(items, { ids: ["a01"], sampleN: 5 }), /not both/);
});
