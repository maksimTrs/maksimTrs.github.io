// The prod trace of one chat call: the numbers of the ChatEvent as one OTLP span, posted to
// Langfuse as OTLP/HTTP JSON. No SDK: the Workers' own OTel export takes no custom spans. Never
// the text of a message (PLAN section 6); test/trace.test.ts holds the allowed attributes.
import type { ChatEvent } from "./events";

export interface Langfuse {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
}

export const langfuseOf = (env: Env): Langfuse | null =>
  env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY
    ? {
        baseUrl: env.LANGFUSE_BASE_URL,
        publicKey: env.LANGFUSE_PUBLIC_KEY,
        secretKey: env.LANGFUSE_SECRET_KEY,
      }
    : null;

/** A Langfuse that hangs must not hold the Worker: the trace is dropped instead. */
const EXPORT_TIMEOUT_MS = 5_000;

type Attribute = {
  key: string;
  value:
    { stringValue: string } | { intValue: string } | { doubleValue: number };
};
const str = (key: string, value: string): Attribute => ({
  key,
  value: { stringValue: value },
});
const int = (key: string, value: number): Attribute => ({
  key,
  value: { intValue: String(value) },
});

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const nanos = (ms: number) => `${ms}000000`;

// OTLP status codes.
const STATUS_OK = 1;
const STATUS_ERROR = 2;

/** One OTLP/JSON body with the span of a chat call that ended at `endMs`. */
export function chatSpan(event: ChatEvent, endMs: number): object {
  const { usage } = event;
  const attributes: Attribute[] = [
    str("langfuse.environment", "prod"),
    str("langfuse.observation.type", "generation"),
    str("gen_ai.operation.name", "chat"),
    str("gen_ai.provider.name", "anthropic"),
    str("gen_ai.request.model", event.model),
    str("chat.outcome", event.outcome),
    ...(event.stopReason ? [str("chat.stop_reason", event.stopReason)] : []),
    // Uncached input apart from the cache, as Claude Code's spans (stage 4.2): Langfuse prices
    // each part at its own rate.
    ...(usage
      ? [
          int("gen_ai.usage.input_tokens", usage.input),
          int("gen_ai.usage.cache_read.input_tokens", usage.cacheRead),
          int("gen_ai.usage.cache_write.input_tokens", usage.cacheWrite),
          int("gen_ai.usage.output_tokens", usage.output),
        ]
      : []),
    // The cost the budget booked, so Langfuse shows what D1 counts, kept reserves included.
    { key: "gen_ai.usage.cost", value: { doubleValue: event.costNusd / 1e9 } },
  ];
  return {
    resourceSpans: [
      {
        resource: { attributes: [str("service.name", "ai-factory-chat")] },
        scopeSpans: [
          {
            scope: { name: "ai-factory-chat" },
            spans: [
              {
                traceId: hex(16),
                spanId: hex(8),
                name: "chat",
                kind: 3, // client: a call to the model
                startTimeUnixNano: nanos(endMs - event.latencyMs),
                endTimeUnixNano: nanos(endMs),
                attributes,
                status: {
                  code: event.outcome === "ok" ? STATUS_OK : STATUS_ERROR,
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

/** Posts the span; a failure is logged and dropped, never retried or shown to the visitor. */
export async function exportChat(
  langfuse: Langfuse | null,
  event: ChatEvent,
  endMs: number,
): Promise<void> {
  if (!langfuse) {
    console.error("trace: Langfuse is not configured, span not sent");
    return;
  }
  try {
    const res = await fetch(`${langfuse.baseUrl}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${langfuse.publicKey}:${langfuse.secretKey}`)}`,
        "content-type": "application/json",
        "x-langfuse-ingestion-version": "4",
      },
      body: JSON.stringify(chatSpan(event, endMs)),
      signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
    });
    if (!res.ok) console.error(`trace: Langfuse answered ${res.status}`);
  } catch (error) {
    console.error("trace: export failed", error);
  }
}
