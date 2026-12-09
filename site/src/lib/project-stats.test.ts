import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readProjectStats } from "../../test/project-stats-source";
import {
  countChatEvals,
  countHarnessTasks,
  countRedTeam,
  lighthouseFloor,
} from "./project-stats";

describe("project stats counters", () => {
  it("counts the chat eval cases", () => {
    expect(countChatEvals("- description: a\n- description: b\n")).toBe(2);
  });

  it("counts the red-team tests, not the plugin list", () => {
    const yaml =
      "redteam:\n  plugins: [a, b, c]\ntests:\n  - vars: {}\n  - vars: {}\n";
    expect(countRedTeam(yaml)).toBe(2);
  });

  it("counts only the tasks inside TASKS", () => {
    const py = [
      "x = Task(",
      "TASKS = (",
      "    Task(",
      '        "a",',
      "    ),",
      "    Task(",
      '        "b",',
      "    ),",
      ")",
      "",
    ].join("\r\n");
    expect(countHarnessTasks(py)).toBe(2);
  });

  it("takes the lowest Lighthouse floor across categories", () => {
    const json = JSON.stringify({
      ci: {
        assert: {
          assertions: {
            "categories:seo": ["error", { minScore: 0.95 }],
            "categories:performance": ["error", { minScore: 0.9 }],
          },
        },
      },
    });
    expect(lighthouseFloor(json)).toEqual({ categories: 2, minScore: 0.9 });
  });

  it("fails loudly on a file it cannot read", () => {
    expect(() => countChatEvals("{}")).toThrow(/cases\.yaml/);
    expect(() => countRedTeam("tests: []")).toThrow(/redteam\.yaml/);
    expect(() => countHarnessTasks("TASKS = ()\n")).toThrow(/harness_evals/);
  });
});

describe("project stats from the repo", () => {
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), "utf8");

  it("agree with an independent count of each file", () => {
    const cases = read("../../../evals/cases.yaml").match(/^- description:/gm);
    // promptfoo writes the number of generated attacks into the file's header.
    const header = /Total cases: (\d+)/.exec(
      read("../../../evals/redteam/redteam.yaml"),
    );
    expect(readProjectStats().map((s) => s.value)).toEqual([
      String(cases?.length),
      header?.[1],
      expect.stringMatching(/^\d+$/),
      "≥ 90",
      "0",
    ]);
  });
});
