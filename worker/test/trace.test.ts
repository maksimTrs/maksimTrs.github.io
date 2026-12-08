import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../src/events";
import { chatSpan, exportChat } from "../src/trace";

// The prod span of one chat call (PLAN section 3): the ChatEvent numbers in OTLP/JSON for
// Langfuse, never the text of a message; an export that fails never reaches the visitor.

afterEach(() => {
  vi.restoreAllMocks();
});

const OK: ChatEvent = {
  event: "chat",
  model: "claude-haiku-5-5",
  outcome: "ok",
  stopReason: "end_turn",
  usage: { input: 20, cacheWrite: 0, cacheRead: 3_000, output: 12 },
  costNusd: 38_000,
  latencyMs: 1_500,
};

type Value = { stringValue?: string; intValue?: string; doubleValue?: number };
interface Span {
  traceId: string;
  spanId: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: { key: string; value: Value }[];
  status: { code: number };
}

const spanOf = (body: object) => {
  const resourceSpans = (
    body as {
      resourceSpans: {
        resource: { attributes: { key: string; value: Value }[] };
        scopeSpans: { spans: Span[] }[];
      }[];
    }
  ).resourceSpans;
  const span = resourceSpans[0]?.scopeSpans[0]?.spans[0];
  if (!span) throw new Error("no span in the body");
  return {
    span,
    resource: resourceSpans[0]?.resource.attributes ?? [],
    attrs: Object.fromEntries(span.attributes.map((a) => [a.key, a.value])),
  };
};

/** Every attribute the prod span may carry: numbers, enums and the model name, no text. */
const ALLOWED = [
  "chat.outcome",
  "chat.stop_reason",
  "gen_ai.operation.name",
  "gen_ai.provider.name",
  "gen_ai.request.model",
  "gen_ai.usage.cache_read.input_tokens",
  "gen_ai.usage.cache_write.input_tokens",
  "gen_ai.usage.cost",
  "gen_ai.usage.input_tokens",
  "gen_ai.usage.output_tokens",
  "langfuse.environment",
  "langfuse.observation.type",
];

describe("the chat span", () => {
  it("is a prod generation with the model, the tokens and the cost in USD", () => {
    const { span, resource, attrs } = spanOf(chatSpan(OK, 1_765_000_001_500));
    expect(Object.keys(attrs).sort()).toEqual(ALLOWED);
    expect(attrs).toMatchObject({
      "langfuse.environment": { stringValue: "prod" },
      "langfuse.observation.type": { stringValue: "generation" },
      "gen_ai.request.model": { stringValue: "claude-haiku-5-5" },
      "gen_ai.usage.input_tokens": { intValue: "20" },
      "gen_ai.usage.cache_read.input_tokens": { intValue: "3000" },
      "gen_ai.usage.cache_write.input_tokens": { intValue: "0" },
      "gen_ai.usage.output_tokens": { intValue: "12" },
      "gen_ai.usage.cost": { doubleValue: 0.000038 },
      "chat.outcome": { stringValue: "ok" },
      "chat.stop_reason": { stringValue: "end_turn" },
    });
    expect(span.name).toBe("chat");
    expect(span.status.code).toBe(1);
    expect(span.endTimeUnixNano).toBe("1765000001500000000");
    expect(span.startTimeUnixNano).toBe("1765000000000000000");
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(resource).toContainEqual({
      key: "service.name",
      value: { stringValue: "ai-factory-chat" },
    });
  });

  it("marks a call without an answer as an error, with no token counts", () => {
    const { span, attrs } = spanOf(
      chatSpan(
        {
          ...OK,
          outcome: "paused",
          stopReason: null,
          usage: null,
          costNusd: 0,
        },
        1_765_000_001_500,
      ),
    );
    expect(span.status.code).toBe(2);
    expect(attrs["chat.outcome"]).toEqual({ stringValue: "paused" });
    expect(Object.keys(attrs).filter((k) => k.includes("tokens"))).toEqual([]);
    expect(attrs["chat.stop_reason"]).toBeUndefined();
  });

  it("books the kept reserve as the cost of a broken stream", () => {
    const { attrs } = spanOf(
      chatSpan(
        { ...OK, outcome: "stream_error", usage: null, costNusd: 1_200_000 },
        1_765_000_001_500,
      ),
    );
    expect(attrs["gen_ai.usage.cost"]).toEqual({ doubleValue: 0.0012 });
  });
});

describe("the export to Langfuse", () => {
  const LANGFUSE = {
    baseUrl: "https://langfuse.test",
    publicKey: "pk-lf-test",
    secretKey: "sk-lf-test",
  };

  it("sends nothing while the keys are not set", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await exportChat(null, OK, Date.now());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Langfuse answers 500",
      () => Promise.resolve(new Response("", { status: 500 })),
    ],
    ["the network fails", () => Promise.reject(new Error("connection reset"))],
  ])("logs and resolves when %s", async (_, answer) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(answer);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(exportChat(LANGFUSE, OK, Date.now())).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });
});
