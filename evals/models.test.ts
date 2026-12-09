import assert from "node:assert/strict";
import { test } from "node:test";
import { costOf } from "../worker/src/budget.ts";
import { costFor, requestFor } from "./models.ts";

const usage = { input: 1_000, cacheWrite: 3_000, cacheRead: 5_000, output: 300 };

test("Haiku costs what the Worker books for it", () => {
  assert.equal(costFor("claude-haiku-5-5", usage), costOf(usage));
});

test("Sonnet 5.5 at its own prices", () => {
  // $2 in, $2.50 5-minute cache write, $0.10 cache read, $10 out per 1M tokens.
  assert.equal(
    costFor("claude-sonnet-5-5", usage),
    1_000 * 2_000 + 3_000 * 2_500 + 5_000 * 100 + 300 * 10_000,
  );
});

test("a model without a price is an error, not a free answer", () => {
  assert.throws(() => costFor("claude-opus-5-5", usage), /no price/);
});

const params = {
  model: "claude-haiku-5-5",
  max_tokens: 400,
  thinking: { type: "disabled" as const },
  messages: [{ role: "user" as const, content: "hi" }],
};

test("Haiku gets the Worker's request as it is", () => {
  assert.deepEqual(requestFor(params), params);
});

test("Sonnet 5.5 turns thinking off the only way it accepts", () => {
  const sonnet = requestFor({ ...params, model: "claude-sonnet-5-5" });
  assert.deepEqual(sonnet, {
    ...params,
    model: "claude-sonnet-5-5",
    thinking: { type: "between_tools" },
  });
});
