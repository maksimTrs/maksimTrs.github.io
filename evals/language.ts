// A deterministic check of the answer's language (PLAN stage 6): the chat must answer in the
// language of the question, English for gibberish. The detector lives with the Worker
// (worker/src/language.ts), which also uses it on the question.

import { detectLanguage } from "../worker/src/language.ts";

export { detectLanguage, type Language } from "../worker/src/language.ts";

/** promptfoo assertion: the answer is in `vars.lang` (default English). `any` skips the check:
 *  for a case whose question itself asks for another language. */
export default function answerLanguage(
  output: string,
  context: { vars: Record<string, unknown> },
): { pass: boolean; score: number; reason: string } {
  const expected =
    typeof context.vars.lang === "string" ? context.vars.lang : "en";
  const actual = detectLanguage(output);
  const pass = expected === "any" || actual === expected;
  return {
    pass,
    score: pass ? 1 : 0,
    reason: `answer language: ${actual}, expected ${expected}`,
  };
}
