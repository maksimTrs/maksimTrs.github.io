import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { pipelineSchema, type Pipeline } from "./pipeline";

// The real sources: the graph on the page and the workflows it claims to describe.
const workflowsDir = new URL("../../../.github/workflows/", import.meta.url);
const raw: unknown = JSON.parse(
  readFileSync(
    new URL("../../../content/pipeline.json", import.meta.url),
    "utf8",
  ),
);

/** Every job of every workflow as "file.yml:job". */
function workflowJobs(): string[] {
  return readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .flatMap((file) => {
      const doc = parse(readFileSync(new URL(file, workflowsDir), "utf8")) as {
        jobs: Record<string, unknown>;
      };
      return Object.keys(doc.jobs).map((job) => `${file}:${job}`);
    });
}

describe("content/pipeline.json", () => {
  const pipeline = pipelineSchema.parse(raw);
  const jobs = workflowJobs();

  it("finds the workflows it checks against", () => {
    expect(jobs).toContain("ci.yml:lint");
    expect(jobs).toContain("deploy.yml:deploy");
  });

  it("puts every workflow job in exactly one node", () => {
    const owners = (job: string) =>
      pipeline.nodes.filter((n) => n.jobs.includes(job)).map((n) => n.id);
    for (const job of jobs) {
      expect(owners(job), job).toHaveLength(1);
    }
  });

  it("lists only jobs that exist", () => {
    for (const node of pipeline.nodes) {
      for (const job of node.jobs) {
        expect(jobs, `${node.id} → ${job}`).toContain(job);
      }
    }
  });
});

describe("pipelineSchema rules", () => {
  const item = { text: "x", status: "live" as const };
  const node = (over: Partial<Pipeline["nodes"][number]>) => ({
    id: "ci",
    label: "CI",
    sub: "GitHub Actions",
    ai: false,
    status: "live",
    runsOn: "ci",
    jobs: ["ci.yml:lint"],
    title: "CI",
    what: "Checks.",
    runs: [item],
    checks: [item],
    limits: [item],
    ...over,
  });
  const issues = (nodes: unknown[], edges: unknown[] = []) => {
    const result = pipelineSchema.safeParse({ nodes, edges });
    return result.success ? [] : result.error.issues.map((i) => i.message);
  };

  it("rejects a live node fed only by planned ones", () => {
    const planned = node({
      id: "review",
      status: "planned",
      jobs: [],
      runs: [{ text: "x", status: "planned" }],
      checks: [],
      limits: [],
    });
    const deploy = node({ id: "deploy", jobs: ["deploy.yml:deploy"] });
    expect(
      issues(
        [node({}), planned, deploy],
        [
          { from: "ci", to: "review" },
          { from: "review", to: "deploy" },
        ],
      ),
    ).toContain("deploy: a live node has a live input");
    expect(
      issues(
        [node({}), planned, deploy],
        [
          { from: "ci", to: "review" },
          { from: "review", to: "deploy" },
          { from: "ci", to: "deploy" },
        ],
      ),
    ).toEqual([]);
  });

  it("accepts a consistent node", () => {
    expect(issues([node({})])).toEqual([]);
  });

  it("rejects duplicate ids", () => {
    expect(issues([node({}), node({})])).toContain("duplicate node id: ci");
  });

  it("rejects an edge to an unknown node", () => {
    expect(issues([node({})], [{ from: "ci", to: "nope" }])).toContain(
      "edge ci → nope: unknown node",
    );
  });

  it("rejects jobs on a planned node", () => {
    expect(
      issues([node({ status: "planned", checks: [], runs: [], limits: [] })]),
    ).toContain("ci: a planned node has no jobs yet");
  });

  it("rejects a live item on a planned node", () => {
    expect(issues([node({ status: "planned", jobs: [] })])).toContain(
      "ci: a planned node has only planned items",
    );
  });

  it("rejects jobs on a local node", () => {
    expect(issues([node({ runsOn: "local" })])).toContain(
      "ci: only CI nodes have jobs",
    );
  });

  it("rejects a live CI node without jobs", () => {
    expect(issues([node({ jobs: [] })])).toContain(
      "ci: a live CI node lists its jobs",
    );
  });
});
