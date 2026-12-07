// The model call: AI Gateway → Anthropic Messages API, streamed (PLAN sections 3–5).
// The Gateway spend limit and the Console limit are backstops; D1 stays the main cap
// (budget.ts): the Gateway books cost after a request ends, so a burst can overshoot it.

import Anthropic from "@anthropic-ai/sdk";
import type { Stream } from "@anthropic-ai/sdk/streaming";
import { MAX_OUTPUT_TOKENS, type Usage } from "./budget";
import { CHAT_MODEL } from "./models";
import { SYSTEM_PROMPT } from "./prompt";

/** Past turns sent with a question: 3 question/answer pairs. */
export const HISTORY_TURNS = 6;

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

export interface Upstream {
  accountId: string;
  gatewayId: string;
  apiKey: string;
  gatewayToken: string;
}

export const gatewayBaseURL = (accountId: string, gatewayId: string) =>
  `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}/anthropic`;

export type Opened =
  | { ok: true; events: Stream<Anthropic.RawMessageStreamEvent> }
  /** `paused`: a spend cap upstream (Console or Gateway) is used up. `billed`: the request may
   *  have reached the model before the failure, so the reserve can't be handed back. */
  | {
      ok: false;
      reason: "paused" | "error";
      billed: boolean;
      /** HTTP status of the refusal, or `connection` when no answer came. */
      status: number | "connection";
      /** Who refused: the Gateway itself, Anthropic behind it, or nobody answered. */
      source: "gateway" | "anthropic" | "network";
      /** The refusal as the upstream worded it: holds no visitor text, safe for the owner. */
      message: string;
      detail: string;
    };

/** Console: the workspace spend limit answers 400 with this message (docs, 2026-12-06). */
const CONSOLE_LIMIT = "workspace API usage limits";
/** Gateway Policies: a used-up cap answers 429 with this message. */
const GATEWAY_LIMIT = "Spending limit exceeded";

export async function openChat(
  upstream: Upstream,
  history: Turn[],
  message: string,
): Promise<Opened> {
  const client = new Anthropic({
    // The SDK sends `apiKey` as `Authorization: Bearer`, which AI Gateway does not pass on as
    // the provider key: the key goes in `x-api-key`, and the SDK's own header is dropped.
    apiKey: "sent-as-x-api-key",
    baseURL: gatewayBaseURL(upstream.accountId, upstream.gatewayId),
    // One attempt: a retry could bill a second time against a single reserve.
    maxRetries: 0,
    timeout: 30_000,
    defaultHeaders: {
      "x-api-key": upstream.apiKey,
      Authorization: null,
      "cf-aig-authorization": `Bearer ${upstream.gatewayToken}`,
      // Gateway logs keep tokens and cost, not the text (PLAN section 9).
      "cf-aig-collect-log-payload": "false",
    },
  });
  try {
    const events = await client.messages.create({
      model: CHAT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      // Thinking would spend the 400-token cap before the answer; a short answer needs none.
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
      system: [
        {
          type: "text",
          text: SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        ...history.map((turn) => ({ role: turn.role, content: turn.text })),
        { role: "user" as const, content: message },
      ],
      stream: true,
    });
    return { ok: true, events };
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionError) {
      return {
        ok: false,
        reason: "error",
        billed: true,
        status: "connection",
        source: "network",
        message: "",
        detail: "connection",
      };
    }
    if (error instanceof Anthropic.APIError) {
      const text = error.apiMessage ?? "";
      // Anthropic stamps every answer with a request id; an answer without one was made
      // by the Gateway itself. Gateway spend limits (Settings → Limits) answer 429 in a
      // shape other than Policies, so any Gateway-made 429 counts as the cap.
      const fromGateway = !error.requestID;
      const paused =
        (error.status === 400 && text.includes(CONSOLE_LIMIT)) ||
        (error.status === 429 &&
          (fromGateway ||
            text.includes(GATEWAY_LIMIT) ||
            error.errorCode === "enforced_spend_limit_reached"));
      return {
        ok: false,
        reason: paused ? "paused" : "error",
        billed: false,
        status: error.status,
        source: fromGateway ? "gateway" : "anthropic",
        message: fromGateway
          ? JSON.stringify(error.error ?? null).slice(0, 300)
          : `${errorType(error.error)}: ${text}`,
        // A Gateway-made body holds no visitor text, so it is safe to log whole.
        detail: fromGateway
          ? `status ${String(error.status)} from gateway: ${JSON.stringify(error.error ?? null).slice(0, 300)}`
          : `status ${String(error.status)}`,
      };
    }
    throw error;
  }
}

/** `authentication_error`, `overloaded_error`… from an Anthropic error body. */
const errorType = (body: unknown) =>
  (body as { error?: { type?: string } } | null)?.error?.type ?? "error";

/** Token counts so far: input from `message_start`, the final numbers from `message_delta`
 *  (cumulative). `final` is false until `message_delta` arrives: the output is unknown. */
export interface Tally {
  usage: Usage;
  final: boolean;
}

export const emptyTally = (): Tally => ({
  usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
  final: false,
});

export function tally(t: Tally, event: Anthropic.RawMessageStreamEvent): void {
  const u =
    event.type === "message_start"
      ? event.message.usage
      : event.type === "message_delta"
        ? event.usage
        : null;
  if (!u) return;
  t.usage = {
    input: u.input_tokens ?? t.usage.input,
    cacheWrite: u.cache_creation_input_tokens ?? t.usage.cacheWrite,
    cacheRead: u.cache_read_input_tokens ?? t.usage.cacheRead,
    output: u.output_tokens ?? t.usage.output,
  };
  if (event.type === "message_delta") t.final = true;
}
