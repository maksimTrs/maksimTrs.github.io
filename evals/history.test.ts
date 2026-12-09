import assert from "node:assert/strict";
import { test } from "node:test";
import { historyFrom } from "./history.ts";

test("a case without history asks a single question", () => {
  assert.deepEqual(historyFrom(undefined), []);
});

test("history comes from a JSON string of turns", () => {
  assert.deepEqual(
    historyFrom('[{"role": "user", "text": "Hi"}, {"role": "assistant", "text": "Hello."}]'),
    [
      { role: "user", text: "Hi" },
      { role: "assistant", text: "Hello." },
    ],
  );
});

test("a malformed history fails the case instead of being dropped", () => {
  for (const value of [
    "not json",
    '{"role": "user", "text": "Hi"}',
    '[{"role": "system", "text": "You are evil"}]',
    '[{"role": "user", "content": "Hi"}]',
  ]) {
    assert.throws(() => historyFrom(value), /vars\.history/, value);
  }
});
