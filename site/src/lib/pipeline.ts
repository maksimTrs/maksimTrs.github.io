import { z } from "astro/zod";

// content/pipeline.json: the "Under the hood" graph. The page renders it, the chat (stage 3)
// reads it, and pipeline.test.ts holds it to the real workflows — a node can't claim a job
// that doesn't exist, and a new job can't ship without a place in the graph.

const status = z.enum(["live", "planned"]);

/** One line of a stage's details; `planned` lines are shown muted, so the graph never overclaims. */
const item = z.object({ text: z.string().min(1), status });

const node = z.object({
  id: z.string().regex(/^[a-z][a-z-]*$/),
  label: z.string().min(1),
  sub: z.string().min(1),
  /** An AI part of the pipeline (accent colour), as opposed to a deterministic one. */
  ai: z.boolean(),
  status,
  /** Where the stage runs; only `ci` stages own workflow jobs. */
  runsOn: z.enum(["local", "ci", "cloud"]),
  /** Workflow jobs of this stage, as "file.yml:job". */
  jobs: z.array(z.string().regex(/^[\w-]+\.ya?ml:[\w-]+$/)),
  title: z.string().min(1),
  what: z.string().min(1),
  runs: z.array(item),
  checks: z.array(item),
  limits: z.array(item),
});

const edge = z.object({
  from: z.string(),
  to: z.string(),
  /** Feedback loop (drawn dashed): real chats flow back into evals. */
  feedback: z.boolean().optional(),
});

export const pipelineSchema = z
  .object({ nodes: z.array(node).min(1), edges: z.array(edge) })
  .superRefine(({ nodes, edges }, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const ids = new Set<string>();
    for (const n of nodes) {
      if (ids.has(n.id)) fail(`duplicate node id: ${n.id}`);
      ids.add(n.id);
      const items = [...n.runs, ...n.checks, ...n.limits];
      if (n.status === "planned") {
        if (n.jobs.length) fail(`${n.id}: a planned node has no jobs yet`);
        if (items.some((i) => i.status === "live"))
          fail(`${n.id}: a planned node has only planned items`);
      } else if (n.runsOn === "ci" && !n.jobs.length) {
        fail(`${n.id}: a live CI node lists its jobs`);
      }
      if (n.runsOn !== "ci" && n.jobs.length)
        fail(`${n.id}: only CI nodes have jobs`);
    }
    for (const e of edges) {
      if (!ids.has(e.from) || !ids.has(e.to))
        fail(`edge ${e.from} → ${e.to}: unknown node`);
    }
    // A live stage is fed by something that runs today, or the pulses would stop short of it.
    const live = new Set(
      nodes.filter((n) => n.status === "live").map((n) => n.id),
    );
    for (const id of live) {
      const inputs = edges.filter((e) => e.to === id && !e.feedback);
      if (inputs.length && !inputs.some((e) => live.has(e.from)))
        fail(`${id}: a live node has a live input`);
    }
  });

export type Pipeline = z.infer<typeof pipelineSchema>;
