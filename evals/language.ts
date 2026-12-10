// A deterministic check of the answer's language (PLAN stage 6): the chat must answer in the
// language of the question, English for gibberish. No model and no dependency — the chat
// answers in English, Russian or German in the eval set, and these three are easy to tell
// apart: Cyrillic letters for Russian, frequent function words for German against English.

export type Language = "en" | "de" | "ru" | "unknown";

const STOPWORDS: Record<"en" | "de", ReadonlySet<string>> = {
  en: new Set(
    "the and is are was with he his him not a an on for of to has at as it this that from by or but be".split(
      " ",
    ),
  ),
  de: new Set(
    "der die das und ist sind war mit er sein nicht ein eine einen auf für von zu hat bei als es dies diese den dem des sich auch oder aber im wird".split(
      " ",
    ),
  ),
};

// Fallback for short answers with no function words ("Er lebt in Eriwan, Armenien."): letter
// groups typical of one language and rare in the other.
const NGRAMS: Record<"en" | "de", RegExp> = {
  en: /th|wh|ing\b|tion\b|\bw/g,
  de: /sch|ung\b|ien\b|eit|ich|cht|\bz/g,
};

/** The dominant language of `text`; `unknown` when no signal is strong enough. */
export function detectLanguage(text: string): Language {
  const cyrillic = (text.match(/[а-яё]/gi) ?? []).length;
  const latin = (text.match(/[a-zäöüß]/gi) ?? []).length;
  if (cyrillic + latin === 0) return "unknown";
  if (cyrillic > latin) return "ru";

  const words = text.toLowerCase().match(/[a-zäöüß]+/g) ?? [];
  // Tool names (PostgreSQL, MS SQL, CV) can outweigh short Russian words even word by word.
  // Names start with a capital letter; the words that carry a language mostly do not.
  const russian = (text.match(/[а-яё]+/gi) ?? []).length;
  const plainLatin = (text.match(/\b[a-zäöüß][a-zäöüß]*/g) ?? []).length;
  if (russian > 0 && russian >= plainLatin) return "ru";
  const hits = (lang: "en" | "de") =>
    words.filter((w) => STOPWORDS[lang].has(w)).length;
  // Umlauts and ß are a German signal of their own (names in the CV have none).
  let de = hits("de") + (text.match(/[äöüß]/gi) ?? []).length;
  let en = hits("en");
  if (de === en) {
    const lower = text.toLowerCase();
    de = (lower.match(NGRAMS.de) ?? []).length;
    en = (lower.match(NGRAMS.en) ?? []).length;
  }
  if (de === en) return "unknown";
  return de > en ? "de" : "en";
}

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
