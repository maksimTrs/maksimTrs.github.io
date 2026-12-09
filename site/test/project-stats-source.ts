import { readFileSync } from "node:fs";
import { projectStats } from "../src/lib/project-stats";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

/** The project's numbers from the real files — what tests compare the page against. */
export function readProjectStats() {
  return projectStats({
    cases: read("../../evals/cases.yaml"),
    redteam: read("../../evals/redteam/redteam.yaml"),
    harness: read("../../evals/harness/harness_evals.py"),
    lighthouse: read("../lighthouserc.json"),
  });
}
