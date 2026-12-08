import { vi } from "vitest";
import { worstCaseCostNusd } from "../src/budget";

// Stubs for everything the Worker calls outside: Turnstile siteverify and the AI Gateway.
// Any other outbound call fails the test.

export const SITEVERIFY =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const GATEWAY_MESSAGES =
  "https://gateway.ai.cloudflare.com/v1/test-account/ai-factory-chat/anthropic/v1/messages";

/** Langfuse OTLP traces endpoint (LANGFUSE_BASE_URL in wrangler.jsonc). */
export const LANGFUSE_TRACES =
  "https://us.cloud.langfuse.com/api/public/otel/v1/traces";

/** Telegram sendMessage with the fixture bot token (vitest.config.ts). */
export const TELEGRAM_SEND =
  "https://api.telegram.org/bottest-bot-token/sendMessage";

export const SITEVERIFY_PASSED = {
  success: true,
  hostname: "maksimtrs.github.io",
  action: "start-chat",
  "error-codes": [],
};

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/** Usage whose cost equals the reserve of one call: the whole prompt written to the cache. */
export const WORST_TOKENS: Tokens = {
  input: 0,
  cacheWrite: 8_000,
  cacheRead: 0,
  output: 400,
};
// Guards the fixture against a change of prices or caps in budget.ts.
if (8_000 * 125 + 400 * 500 !== worstCaseCostNusd()) {
  throw new Error("WORST_TOKENS no longer match worstCaseCostNusd()");
}

const usage = (t: Tokens) => ({
  input_tokens: t.input,
  cache_creation_input_tokens: t.cacheWrite,
  cache_read_input_tokens: t.cacheRead,
  output_tokens: t.output,
});

/** The events of one streamed answer, as the Messages API sends them. */
export function answerEvents(
  chunks: string[],
  tokens: Tokens = { input: 20, cacheWrite: 0, cacheRead: 3_000, output: 12 },
): object[] {
  return [
    {
      type: "message_start",
      message: {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { ...usage(tokens), output_tokens: 1 },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    ...chunks.map((text) => ({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    })),
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: usage(tokens),
    },
    { type: "message_stop" },
  ];
}

const encode = (events: object[]) =>
  events
    .map(
      (e) =>
        `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`,
    )
    .join("");

/** A 200 event-stream response carrying `events`. */
export const sse = (events: object[]) =>
  new Response(encode(events), {
    headers: { "content-type": "text/event-stream" },
  });

/** An event stream that sends `events`, then breaks off without `message_delta`. */
export function brokenSse(events: object[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(encode(events)));
      controller.error(new Error("connection reset"));
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
}

export type GatewayHandler = (request: Request) => Promise<Response> | Response;

/** A gateway request as seen by the stub. The body is read on the spot: workerd forbids
 *  reading it later from the test, outside the request that made it. */
export interface SeenRequest {
  headers: Headers;
  body: Record<string, unknown>;
}

/** A Telegram message as the Worker sent it. */
export interface SentAlert {
  chat_id: string;
  text: string;
  parse_mode?: string;
}

/**
 * Routes outbound fetches: siteverify passes, the gateway answers with `gateway`, Telegram
 * accepts, Langfuse answers with `langfuse`. Returns the gateway requests, the Telegram
 * messages and the trace exports seen, in order.
 */
export function stubUpstream(
  gateway: GatewayHandler = () => sse(answerEvents(["Hello", " there."])),
  langfuse: GatewayHandler = () => Response.json({}),
) {
  const seen: SeenRequest[] = [];
  const sent: SentAlert[] = [];
  const traces: { headers: Headers; body: string }[] = [];
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === SITEVERIFY) return Response.json(SITEVERIFY_PASSED);
      if (request.url === GATEWAY_MESSAGES) {
        seen.push({
          headers: request.headers,
          body: await request.clone().json(),
        });
        return gateway(request);
      }
      if (request.url === TELEGRAM_SEND) {
        sent.push(await request.json());
        return Response.json({ ok: true });
      }
      if (request.url === LANGFUSE_TRACES) {
        traces.push({
          headers: request.headers,
          body: await request.clone().text(),
        });
        return langfuse(request);
      }
      throw new Error(`unexpected outbound fetch: ${request.url}`);
    });
  return { spy, seen, sent, traces };
}

/** The `i`-th gateway request; fails the test if there was none. */
export function nth(seen: SeenRequest[], i: number): SeenRequest {
  const request = seen[i];
  if (!request) throw new Error(`no gateway request #${i}`);
  return request;
}

/** Reads a server-sent event stream into `{event, data}` pairs. */
export async function readEvents(
  res: Response,
): Promise<{ event: string; data: Record<string, unknown> }[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? "";
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}");
      return { event, data };
    });
}
