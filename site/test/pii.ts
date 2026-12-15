/**
 * Personal data that must never reach the public repo, the site or the CV PDF.
 * Heuristics, tuned to resume.md: periods are `MM/YYYY`, so a full `DD.MM.YYYY` date is suspect.
 */
export const PII_PATTERNS: Record<string, RegExp> = {
  email: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i,
  phone: /\+?\d[\d\s().-]{7,}\d/,
  "date of birth":
    /\b(date of birth|DOB|born)\b|\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/i,
};

/** The one public contact: the CV's address for recruiters and ATS (owner's decision). Any
 *  other email is still personal data. */
export const CV_EMAIL = "maksimtrsv1@gmail.com";

/** Names of the patterns found in the text: empty means clean. */
export function findPii(text: string): string[] {
  const rest = text.replaceAll(CV_EMAIL, "");
  return Object.entries(PII_PATTERNS)
    .filter(([, pattern]) => pattern.test(rest))
    .map(([name]) => name);
}
