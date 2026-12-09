// The cost of one eval run, as Markdown for the job summary (PLAN stage 6):
// node summary.ts results.json >> "$GITHUB_STEP_SUMMARY"
// The chat's cost comes from provider.ts (the Worker's own price table). promptfoo reports the
// judge's tokens but no price for it, so the judge is priced here.

import { readFileSync } from "node:fs";

/** Claude Sonnet 5.5, dollars per token (Anthropic pricing, as in the Langfuse project models). */
const JUDGE_PRICE = { input: 2e-6, output: 10e-6 };

interface Tokens {
  prompt?: number;
  completion?: number;
}
interface Result {
  success: boolean;
  cost?: number;
  testCase?: { description?: string };
  // Red-team cases carry no description: the plugin and the strategy name them.
  metadata?: { pluginId?: string; strategyId?: string };
  tokenUsage?: Tokens & { assertions?: Tokens };
}

const file = process.argv[2];
if (!file) throw new Error("usage: node summary.ts results.json");
const results: Result[] = JSON.parse(readFileSync(file, "utf8")).results.results;

const sum = (pick: (r: Result) => number | undefined) =>
  results.reduce((total, r) => total + (pick(r) ?? 0), 0);
const chat = sum((r) => r.cost);
const judgeIn = sum((r) => r.tokenUsage?.assertions?.prompt);
const judgeOut = sum((r) => r.tokenUsage?.assertions?.completion);
const judge = judgeIn * JUDGE_PRICE.input + judgeOut * JUDGE_PRICE.output;
const failed = results.filter((r) => !r.success);
const usd = (n: number) => `$${n.toFixed(4)}`;

const lines = [
  "### Chat evals",
  "",
  `${results.length - failed.length} / ${results.length} passed`,
  "",
  "| | tokens in / out | cost |",
  "|---|---|---|",
  `| chat (provider) | ${sum((r) => r.tokenUsage?.prompt)} / ${sum((r) => r.tokenUsage?.completion)} | ${usd(chat)} |`,
  `| judge (Sonnet) | ${judgeIn} / ${judgeOut} | ${usd(judge)} |`,
  `| **total** | | **${usd(chat + judge)}** |`,
];
if (failed.length) {
  lines.push("", "Failed:", ...failed.map((r) => `- ${r.testCase?.description ?? [r.metadata?.pluginId, r.metadata?.strategyId ?? "basic"].join(" / ")}`));
}
console.log(lines.join("\n"));
