import assert from "node:assert/strict";
import { test } from "node:test";
import { compareTable, type Result } from "./compare.ts";

const result = (
  label: string,
  success: boolean,
  latencyMs: number,
  cost: number,
  judge = { prompt: 0, completion: 0 },
): Result => ({
  success,
  latencyMs,
  cost,
  provider: { id: "file://provider.ts", label },
  testCase: { description: `${label} ${latencyMs}` },
  tokenUsage: { assertions: judge },
});

test("one row per model: passed, latency, cost per answer and per run", () => {
  const table = compareTable([
    result("Haiku 5.5", true, 1_000, 0.001, { prompt: 1_000, completion: 100 }),
    result("Haiku 5.5", true, 3_000, 0.003),
    result("Sonnet 5.5", true, 2_000, 0.02),
    result("Sonnet 5.5", false, 4_000, 0.04),
  ]);
  // Judge: 1000 × $2/1M + 100 × $10/1M = $0.003.
  assert.match(table, /\| Haiku 5\.5 \| 2 \/ 2 \| 2\.0 s \| 3\.0 s \| \$0\.0020 \| \$0\.0040 \| \$0\.0030 \| \$0\.0070 \|/);
  assert.match(table, /\| Sonnet 5\.5 \| 1 \/ 2 \| 3\.0 s \| 4\.0 s \| \$0\.0300 \| \$0\.0600 \| \$0\.0000 \| \$0\.0600 \|/);
  assert.match(table, /\*\*Total\*\*.*\*\*\$0\.0670\*\*/);
  assert.match(table, /Sonnet 5\.5 failed:\n- Sonnet 5\.5 4000/);
  assert.doesNotMatch(table, /Haiku 5\.5 failed/);
});

test("p95 is the nearest rank, not an average", () => {
  const latencies = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
  const table = compareTable(latencies.map((ms) => result("Haiku 5.5", true, ms, 0)));
  // 20 answers: the 19th fastest (1.9 s) is the 95th percentile.
  assert.match(table, /\| Haiku 5\.5 \| 20 \/ 20 \| 1\.1 s \| 1\.9 s \|/);
});

test("an answer that failed with an error has no latency to count", () => {
  const broken: Result = {
    ...result("Haiku 5.5", false, 200, 0),
    error: "AuthenticationError: 401",
  };
  const table = compareTable([result("Haiku 5.5", true, 2_000, 0.001), broken]);
  assert.match(table, /\| Haiku 5\.5 \| 1 \/ 2 \| 2\.0 s \| 2\.0 s \|/);
});
