import { describe, expect, it } from "vitest";
import models from "../../config/models.yaml";
import notes from "../../content/chat-notes.md";
import pipeline from "../../content/pipeline.json";
import resume from "../../content/resume.md";
import { MAX_OUTPUT_TOKENS } from "../src/budget";
import {
  buildSystemPrompt,
  chatParams,
  LANGUAGE_NOTE,
  modelFor,
  RUSSIAN_NOTE,
} from "../src/chat-params";
import { CHAT_MODEL } from "../src/models";
import { SYSTEM_PROMPT } from "../src/prompt";

// evals/ load chat-params in Node and pass the files themselves: the same inputs must give
// the Worker's prompt and request, or evals would test a copy of the chat, not the chat.

describe("chat params shared with evals", () => {
  it("builds the Worker's system prompt from the raw content files", () => {
    expect(buildSystemPrompt(resume, notes, pipeline)).toBe(SYSTEM_PROMPT);
  });

  it("reads the chat model from the raw models.yaml", () => {
    expect(modelFor(models, "chat")).toBe(CHAT_MODEL);
    expect(() => modelFor(models, "nope")).toThrow(/no "nope" model/);
  });

  it("puts the history and the question after a cached system prompt", () => {
    const params = chatParams(
      CHAT_MODEL,
      "system text",
      [{ role: "user", text: "earlier" }],
      "now?",
    );
    expect(params).toEqual({
      model: CHAT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
      system: [
        {
          type: "text",
          text: "system text",
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        { role: "user", content: "earlier" },
        {
          role: "user",
          content: [
            { type: "text", text: "now?" },
            { type: "text", text: LANGUAGE_NOTE },
          ],
        },
      ],
    });
  });

  // Found by the evals gate: after German turns, a Russian question got a German answer in
  // about half the runs. The rule sits before the whole history; the note sits right after
  // the question, where the answer starts.
  it("reminds the answer language after the question when earlier turns exist", () => {
    const first = chatParams(CHAT_MODEL, "system text", [], "Wo lebt Maksim?");
    expect(first.messages).toEqual([
      { role: "user", content: "Wo lebt Maksim?" },
    ]);
    expect(LANGUAGE_NOTE).toMatch(/language of the message above/);
  });

  // The general note still lost to German turns in 2 of 3 runs. Cyrillic is told apart
  // reliably, so a Russian question gets a note in Russian that names the language; Latin
  // script keeps the general note (a short German question can read as English).
  it("names Russian in Russian when the question is Russian", () => {
    const turns = [{ role: "user" as const, text: "Wo lebt Maksim?" }];
    const last = (message: string) =>
      chatParams(CHAT_MODEL, "system text", turns, message).messages.at(-1);
    expect(last("С какими базами данных он работал?")).toEqual({
      role: "user",
      content: [
        { type: "text", text: "С какими базами данных он работал?" },
        { type: "text", text: RUSSIAN_NOTE },
      ],
    });
    expect(RUSSIAN_NOTE).toMatch(/по-русски/);
    expect(last("Bei welcher Firma arbeitet er?")).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Bei welcher Firma arbeitet er?" },
        { type: "text", text: LANGUAGE_NOTE },
      ],
    });
  });
});
