// The chat as promptfoo sees it: the Worker's own system prompt and request parameters
// (worker/src/chat-params.ts) built from the same files, sent straight to Anthropic with the
// `evals` workspace key. Tests the model's behaviour; the Worker around it has its own tests.

import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import type { ApiProvider, ProviderResponse } from "promptfoo";
import { costOf } from "../worker/src/budget";
import { buildSystemPrompt, chatParams, modelFor } from "../worker/src/chat-params";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const MODEL = modelFor(read("../config/models.yaml"), "chat");
const SYSTEM = buildSystemPrompt(
  read("../content/resume.md"),
  JSON.parse(read("../content/pipeline.json")),
);

export default class ChatProvider implements ApiProvider {
  // Reads ANTHROPIC_API_KEY, the `evals` workspace key (CI maps ANTHROPIC_EVALS_KEY to it).
  // Retries are fine here, unlike in the Worker: no visitor budget is reserved per call.
  private readonly client = new Anthropic({ maxRetries: 2, timeout: 60_000 });

  id = () => `chat:${MODEL}`;

  async callApi(question: string): Promise<ProviderResponse> {
    try {
      const answer = await this.client.messages.create(
        chatParams(MODEL, SYSTEM, [], question),
      );
      const usage = {
        input: answer.usage.input_tokens,
        cacheWrite: answer.usage.cache_creation_input_tokens ?? 0,
        cacheRead: answer.usage.cache_read_input_tokens ?? 0,
        output: answer.usage.output_tokens,
      };
      return {
        output: answer.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join(""),
        cost: costOf(usage) / 1e9,
        tokenUsage: {
          prompt: usage.input + usage.cacheWrite + usage.cacheRead,
          completion: usage.output,
          total: usage.input + usage.cacheWrite + usage.cacheRead + usage.output,
        },
      };
    } catch (error) {
      return { error: String(error) };
    }
  }
}
