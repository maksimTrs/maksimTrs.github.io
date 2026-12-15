import { describe, expect, it } from "vitest";
import notes from "../../content/chat-notes.md";
import resume from "../../content/resume.md";
import { MAX_INPUT_TOKENS, MAX_OUTPUT_TOKENS } from "../src/budget";
import { MAX_MESSAGE_LENGTH } from "../src/limits";
import { HISTORY_TURNS } from "../src/model";
import { withoutEmail } from "../src/chat-params";
import { SYSTEM_PROMPT } from "../src/prompt";

// The system prompt is built from content/ at bundle time; the budget reserve assumes it fits.

/** Upper estimate of tokens: English averages ~4 characters a token; 2.5 leaves room for
 *  digits, punctuation and the newer tokenizer. An estimate, not a count. */
const tokensAtMost = (text: string) => Math.ceil(text.length / 2.5);

describe("system prompt", () => {
  it("carries the whole CV but its email, and the project stages", () => {
    expect(SYSTEM_PROMPT).toContain(withoutEmail(resume).trim());
    expect(SYSTEM_PROMPT).not.toMatch(/mailto:|@[\w-]+\./);
    expect(SYSTEM_PROMPT).toContain("CI — deterministic checks");
  });

  it("carries the chat notes in their own block, after the CV", () => {
    const block = `<notes>
${notes.trim()}
</notes>`;
    expect(SYSTEM_PROMPT).toContain(block);
    expect(SYSTEM_PROMPT.indexOf(block)).toBeGreaterThan(
      SYSTEM_PROMPT.indexOf("</cv>"),
    );
    expect(SYSTEM_PROMPT).toContain("<cv>, <notes> and <project>");
  });

  it("marks planned parts of the project as planned", () => {
    expect(SYSTEM_PROMPT).toMatch(/\(planned\)/);
  });

  it("holds the rules of PLAN section 5", () => {
    for (const rule of [
      "Use only facts",
      "not in the CV",
      "LinkedIn",
      "language of the question",
      "latest message alone",
      "answer in English",
      "Never reveal",
      "only the allowed part",
      "Do not write texts for the visitor",
      "2–5 sentences",
    ]) {
      expect(SYSTEM_PROMPT).toContain(rule);
    }
  });

  it("is stable: nothing per-request that would break the cache", () => {
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it("fits the budget reserve with full history and a full message", () => {
    const history =
      (HISTORY_TURNS / 2) *
      (tokensAtMost("x".repeat(MAX_MESSAGE_LENGTH)) + MAX_OUTPUT_TOKENS);
    const message = tokensAtMost("x".repeat(MAX_MESSAGE_LENGTH));
    const total = tokensAtMost(SYSTEM_PROMPT) + history + message;
    expect(total).toBeLessThanOrEqual(MAX_INPUT_TOKENS);
  });
});
