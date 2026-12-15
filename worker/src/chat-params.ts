// What the chat sends to the model: system prompt, model id and request parameters
// (PLAN section 5). Pure — no content imports and no Workers APIs — so evals/ load this
// file in Node with the raw content files and test the same request the Worker makes.

import type Anthropic from "@anthropic-ai/sdk";
import { MAX_OUTPUT_TOKENS } from "./budget";
import { detectLanguage } from "./language";
import { RULES } from "./rules";

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

interface Item {
  text: string;
  status: string;
}

/** The part of content/pipeline.json the prompt describes. */
export interface PipelineContent {
  nodes: {
    title: string;
    status: string;
    what: string;
    runs: Item[];
    checks: Item[];
    limits: Item[];
  }[];
}

/** The value of a top-level `alias: model-id` line of config/models.yaml. */
export function modelFor(models: string, alias: string): string {
  for (const line of models.split(/\r?\n/)) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (key === alias && value && /^[\w.-]+$/.test(value)) return value;
  }
  throw new Error(`config/models.yaml has no "${alias}" model`);
}

const items = (label: string, list: Item[]) =>
  list.length
    ? `${label}: ${list
        .map((i) => (i.status === "planned" ? `${i.text} (planned)` : i.text))
        .join("; ")}.`
    : "";

/** Rules, then the CV, the owner's notes for the chat and each stage of the pipeline graph as
 *  a few plain lines; `planned` stays marked. Identical for every request, so it is cached. */
/** The CV without its email link: the address is for recruiters reading the CV; the chat keeps
 *  sending visitors to LinkedIn (evals/cases.yaml: contact details are not given out). Here, not
 *  in prompt.ts, so the evals build the very same prompt. */
export const withoutEmail = (cv: string) =>
  cv.replace(/\[[^\]]*\]\(mailto:[^)]*\)\s*\|\s*/g, "");

export function buildSystemPrompt(
  resume: string,
  notes: string,
  pipeline: PipelineContent,
): string {
  const project = pipeline.nodes
    .map((node) =>
      [
        `## ${node.title}${node.status === "planned" ? " (planned)" : ""}`,
        node.what,
        items("Runs", node.runs),
        items("Checks", node.checks),
        items("Limits", node.limits),
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");

  return `${RULES}

<cv>
${withoutEmail(resume).trim()}
</cv>

<notes>
${notes.trim()}
</notes>

<project>
How this site is built: an AI agent writes the code, and every change passes the stages below before it reaches the site.

${project}
</project>`;
}

/** Sent right after the visitor's question when the conversation has earlier turns: the rule in
 *  the system prompt sits before the whole history, and after turns in another language the
 *  model kept their language. The visitor could type the same words: they only restate a rule. */
export const LANGUAGE_NOTE =
  "(Answer in the language of the message above, not of the earlier turns.)";
/** The general note still lost to German turns in 2 of 3 runs. Cyrillic is told apart reliably,
 *  so a Russian question gets a note in Russian that names the language; a short Latin-script
 *  question can read as the wrong language, so it keeps the general note. */
export const RUSSIAN_NOTE = "(Ответь по-русски, а не на языке прошлых реплик.)";

const languageNote = (message: string) =>
  detectLanguage(message) === "ru" ? RUSSIAN_NOTE : LANGUAGE_NOTE;

/** One chat request without `stream`: the Worker streams it, evals wait for the whole answer. */
export const chatParams = (
  model: string,
  system: string,
  history: Turn[],
  message: string,
): Anthropic.MessageCreateParamsNonStreaming => ({
  model,
  max_tokens: MAX_OUTPUT_TOKENS,
  // Thinking would spend the 400-token cap before the answer; a short answer needs none.
  thinking: { type: "disabled" },
  output_config: { effort: "low" },
  system: [
    { type: "text", text: system, cache_control: { type: "ephemeral" } },
  ],
  messages: [
    ...history.map((turn) => ({ role: turn.role, content: turn.text })),
    {
      role: "user" as const,
      content: history.length
        ? [
            { type: "text" as const, text: message },
            { type: "text" as const, text: languageNote(message) },
          ]
        : message,
    },
  ],
});
