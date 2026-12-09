// The model comparison as one Markdown table (PLAN stage 8), from the results of compare.yaml:
// node compare.ts results.json >> "$GITHUB_STEP_SUMMARY"
// Chat cost per answer comes from provider.ts (evals/models.ts prices); the judge is priced
// here, as in summary.ts. Latency is the model's own time, as provider.ts measures it.

import { readFileSync } from "node:fs";
import { costFor } from "./models.ts";

interface Tokens {
  prompt?: number;
  completion?: number;
}
export interface Result {
  success: boolean;
  cost?: number;
  latencyMs?: number;
  error?: string | null;
  provider: { id: string; label?: string };
  testCase?: { description?: string };
  tokenUsage?: { assertions?: Tokens };
}

const usd = (n: number) => `$${n.toFixed(4)}`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The judge (Sonnet 5.5) for the assertions of one answer, in dollars. */
const judgeCost = (r: Result) =>
  costFor("claude-sonnet-5-5", {
    input: r.tokenUsage?.assertions?.prompt ?? 0,
    cacheWrite: 0,
    cacheRead: 0,
    output: r.tokenUsage?.assertions?.completion ?? 0,
  }) / 1e9;

export function compareTable(results: Result[]): string {
  const byModel = Map.groupBy(results, (r) => r.provider.label || r.provider.id);
  const rows: string[] = [];
  const failures: string[] = [];
  let total = 0;
  for (const [model, answers] of byModel) {
    const passed = answers.filter((r) => r.success).length;
    // An answer that ended in an error has no latency of its own.
    const latencies = answers
      .flatMap((r) => (r.error || r.latencyMs === undefined ? [] : [r.latencyMs]))
      .sort((a, b) => a - b);
    const mean = latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length;
    const p95 = latencies[Math.ceil(0.95 * latencies.length) - 1] ?? 0;
    const chat = answers.reduce((sum, r) => sum + (r.cost ?? 0), 0);
    const judge = answers.reduce((sum, r) => sum + judgeCost(r), 0);
    total += chat + judge;
    rows.push(
      `| ${model} | ${passed} / ${answers.length} | ${seconds(mean || 0)} | ${seconds(p95)} | ` +
        `${usd(chat / answers.length)} | ${usd(chat)} | ${usd(judge)} | ${usd(chat + judge)} |`,
    );
    const failed = answers.filter((r) => !r.success);
    if (failed.length) {
      failures.push(
        "",
        `${model} failed:`,
        ...failed.map((r) => `- ${r.testCase?.description ?? "(no description)"}`),
      );
    }
  }
  return [
    "### Chat model comparison",
    "",
    "| model | passed | mean latency | p95 latency | cost / answer | chat | judge | run |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    `| **Total** | | | | | | | **${usd(total)}** |`,
    ...failures,
  ].join("\n");
}

if (import.meta.main) {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node compare.ts results.json");
  console.log(compareTable(JSON.parse(readFileSync(file, "utf8")).results.results));
}
