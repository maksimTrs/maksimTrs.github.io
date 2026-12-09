// One structured log line per chat call: numbers only, never the text of a message (PLAN
// section 6). src/trace.ts sends the same fields to Langfuse as a span; test/chat.test.ts
// holds the shape.
import type { Usage } from "./budget";

/** `withheld`: the answer started to print the prompt and was cut (src/leak.ts). */
export type ChatOutcome =
  "ok" | "paused" | "upstream_error" | "stream_error" | "withheld";

export interface ChatEvent {
  event: "chat";
  model: string;
  outcome: ChatOutcome;
  /** Why the model stopped (`end_turn`, `max_tokens`, `refusal`…), when it got that far. */
  stopReason: string | null;
  usage: Usage | null;
  costNusd: number;
  latencyMs: number;
}

export const logChat = (event: ChatEvent) => {
  console.log(JSON.stringify(event));
};
