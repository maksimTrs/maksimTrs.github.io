// What changes when evals run the chat on a model other than the Worker's (PLAN stage 8):
// the price and the thinking switch. The Worker serves Haiku only, so its own price table and
// request (worker/src/budget.ts, chat-params.ts) stay as they are.

import type { Usage } from "../worker/src/budget.ts";

/** Nano-dollars per token, prompts up to 100K tokens, 5-minute cache write (Anthropic pricing,
 *  checked 2026-12-09). Haiku must match the Worker's table: models.test.ts compares them. */
const PRICE_NUSD: Record<string, Usage> = {
  "claude-haiku-5-5": { input: 100, cacheWrite: 125, cacheRead: 10, output: 500 },
  "claude-sonnet-5-5": { input: 2_000, cacheWrite: 2_500, cacheRead: 100, output: 10_000 },
};

/** What a call cost on `model`, in nano-dollars. */
export function costFor(model: string, usage: Usage): number {
  const price = PRICE_NUSD[model];
  if (!price) throw new Error(`evals/models.ts has no price for ${model}`);
  return (
    usage.input * price.input +
    usage.cacheWrite * price.cacheWrite +
    usage.cacheRead * price.cacheRead +
    usage.output * price.output
  );
}

/** The Worker's request for `params.model`. Sonnet 5.5 answers `thinking: disabled` with a 400;
 *  `between_tools` is its thinking-off setting (no thinking before the answer). */
export const requestFor = <P extends { model: string; thinking?: unknown }>(params: P): P =>
  params.model === "claude-sonnet-5-5"
    ? { ...params, thinking: { type: "between_tools" } }
    : params;
