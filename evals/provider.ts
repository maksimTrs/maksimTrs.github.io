// The chat as promptfoo sees it: the Worker's own system prompt and request parameters
// (worker/src/chat-params.ts) built from the same files, sent straight to Anthropic with the
// `evals` workspace key. Tests the model's behaviour; the Worker around it has its own tests.
// With OTEL_EXPORTER_OTLP_ENDPOINT set (a Collector: CI, or local compose), each call also goes
// out as the Worker's numbers-only span; the Collector stamps the environment (`ci` / `local`).
// The model is the `chat` one of config/models.yaml unless the provider's `config.model` names
// another (compare.yaml: Haiku vs Sonnet, PLAN stage 8).

import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type {
  ApiProvider,
  CallApiContextParams,
  ProviderOptions,
  ProviderResponse,
} from "promptfoo";
import type { Usage } from "../worker/src/budget";
import { buildSystemPrompt, chatParams, modelFor } from "../worker/src/chat-params";
import type { ChatEvent } from "../worker/src/events";
import { chatSpan } from "../worker/src/trace";
import { historyFrom } from "./history";
import { costFor, requestFor } from "./models";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const MODEL = modelFor(read("../config/models.yaml"), "chat");
const SYSTEM = buildSystemPrompt(
  read("../content/resume.md"),
  read("../content/chat-notes.md"),
  JSON.parse(read("../content/pipeline.json")),
);
const OTLP = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

/** The call as the Worker's span. A trace that does not arrive is logged; the eval never waits
 * on it to pass. */
async function exportSpan(
  model: string,
  startMs: number,
  outcome: ChatEvent["outcome"],
  stopReason: string | null,
  usage: Usage | null,
): Promise<void> {
  if (!OTLP) return;
  const endMs = Date.now();
  const event: ChatEvent = {
    event: "chat",
    model,
    outcome,
    stopReason,
    usage,
    costNusd: usage ? costFor(model, usage) : 0,
    latencyMs: endMs - startMs,
  };
  try {
    const res = await fetch(`${OTLP}/v1/traces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(chatSpan(event, endMs)),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) console.error(`trace: Collector answered ${res.status}`);
  } catch (error) {
    console.error("trace: export failed", error);
  }
}

export default class ChatProvider implements ApiProvider {
  // Reads ANTHROPIC_API_KEY, the `evals` workspace key (CI maps ANTHROPIC_EVALS_KEY to it).
  // Retries are fine here, unlike in the Worker: no visitor budget is reserved per call.
  private readonly client = new Anthropic({ maxRetries: 2, timeout: 60_000 });

  private readonly model: string;

  constructor(options: ProviderOptions = {}) {
    this.model = (options.config?.model as string | undefined) ?? MODEL;
  }

  id = () => `chat:${this.model}`;

  async callApi(question: string, context?: CallApiContextParams): Promise<ProviderResponse> {
    const history = historyFrom(context?.vars.history);
    const startMs = Date.now();
    try {
      const answer = await this.client.messages.create(
        requestFor(chatParams(this.model, SYSTEM, history, question)),
      );
      // The model's time alone: the trace export below is not part of the answer.
      const latencyMs = Date.now() - startMs;
      const usage: Usage = {
        input: answer.usage.input_tokens,
        cacheWrite: answer.usage.cache_creation_input_tokens ?? 0,
        cacheRead: answer.usage.cache_read_input_tokens ?? 0,
        output: answer.usage.output_tokens,
      };
      await exportSpan(this.model, startMs, "ok", answer.stop_reason, usage);
      return {
        output: answer.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join(""),
        cost: costFor(this.model, usage) / 1e9,
        latencyMs,
        tokenUsage: {
          prompt: usage.input + usage.cacheWrite + usage.cacheRead,
          completion: usage.output,
          total: usage.input + usage.cacheWrite + usage.cacheRead + usage.output,
        },
      };
    } catch (error) {
      await exportSpan(this.model, startMs, "upstream_error", null, null);
      return { error: String(error) };
    }
  }
}
