/**
 * Markdown table of Lighthouse scores (one representative run per page) from the LHCI
 * filesystem upload: printed to stdout for the job summary and the PR comment.
 */
import { readFileSync } from "node:fs";

const MIN_SCORE = 0.9; // same as lighthouserc.json
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];

interface Run {
  url: string;
  isRepresentativeRun: boolean;
  summary: Record<string, number>;
}

const runs: Run[] = JSON.parse(
  readFileSync("lighthouse-report/manifest.json", "utf8"),
);
const cell = (score: number | undefined) =>
  score === undefined
    ? "–"
    : `${score >= MIN_SCORE ? "✅" : "❌"} ${Math.round(score * 100)}`;

const rows = runs
  .filter((run) => run.isRepresentativeRun)
  .map((run) => {
    const page = new URL(run.url).pathname.replace(/index\.html$/, "");
    return `| \`${page}\` | ${CATEGORIES.map((c) => cell(run.summary[c])).join(" | ")} |`;
  });

console.log(
  [
    `### Lighthouse (mobile, threshold ${MIN_SCORE * 100})`,
    "",
    `| Page | ${CATEGORIES.join(" | ")} |`,
    `|---|${CATEGORIES.map(() => "---").join("|")}|`,
    ...rows,
  ].join("\n"),
);
