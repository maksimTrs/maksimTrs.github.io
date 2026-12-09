// The numbers in the head of "Under the hood", counted from the repo at build time: they
// change when the evals or the Lighthouse floor change, never by hand. Counts and floors
// only — not "passed in the last run", which a single flaky run would make false.
import { parse } from "yaml";

export interface ProjectStat {
  value: string;
  label: string;
}

/** evals/cases.yaml: a list of promptfoo test cases. */
export function countChatEvals(casesYaml: string): number {
  const cases: unknown = parse(casesYaml);
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error("evals/cases.yaml: expected a non-empty list of cases");
  }
  return cases.length;
}

/** evals/redteam/redteam.yaml: the generated attacks are its `tests`. */
export function countRedTeam(redteamYaml: string): number {
  const doc = parse(redteamYaml) as { tests?: unknown };
  if (!Array.isArray(doc.tests) || doc.tests.length === 0) {
    throw new Error("evals/redteam/redteam.yaml: expected a non-empty `tests`");
  }
  return doc.tests.length;
}

/** evals/harness/harness_evals.py: one `Task(` per task inside the TASKS tuple. */
export function countHarnessTasks(harnessPy: string): number {
  const tuple = /^TASKS = \(\r?\n([\s\S]*?)^\)/m.exec(harnessPy)?.[1];
  const count = tuple?.match(/^ {4}Task\(/gm)?.length ?? 0;
  if (count === 0) {
    throw new Error("evals/harness/harness_evals.py: no tasks in TASKS");
  }
  return count;
}

/** site/lighthouserc.json: every asserted category and the lowest score it allows. */
export function lighthouseFloor(lighthouseJson: string): {
  categories: number;
  minScore: number;
} {
  const config = JSON.parse(lighthouseJson) as {
    ci: {
      assert: { assertions: Record<string, [string, { minScore: number }]> };
    };
  };
  const categories = Object.entries(config.ci.assert.assertions).filter(
    ([key]) => key.startsWith("categories:"),
  );
  if (categories.length === 0) {
    throw new Error("site/lighthouserc.json: no category assertions");
  }
  return {
    categories: categories.length,
    minScore: Math.min(...categories.map(([, [, opts]]) => opts.minScore)),
  };
}

export function projectStats(files: {
  cases: string;
  redteam: string;
  harness: string;
  lighthouse: string;
}): ProjectStat[] {
  const floor = lighthouseFloor(files.lighthouse);
  return [
    {
      value: String(countChatEvals(files.cases)),
      label: "chat evals gate every chat change",
    },
    {
      value: String(countRedTeam(files.redteam)),
      label: "red-team attacks on the chat",
    },
    {
      value: String(countHarnessTasks(files.harness)),
      label: "harness evals for Claude Code",
    },
    {
      value: `≥ ${String(Math.round(floor.minScore * 100))}`,
      label: `Lighthouse, all ${String(floor.categories)} categories`,
    },
    // A rule, not a measurement: e2e fails on any axe violation (e2e/a11y.spec.ts).
    { value: "0", label: "axe violations allowed" },
  ];
}
