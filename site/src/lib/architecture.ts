import { z } from "astro/zod";

// content/architecture.json: the static architecture diagram under the pipeline graph.
// Where each part runs and what it talks to; `planned` parts are drawn muted, as in the graph.
// Positions are presentation and live in ArchitectureDiagram.astro, not here.

const status = z.enum(["live", "planned"]);
const item = z.object({ text: z.string().min(1), status });

const box = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  title: z.string().min(1),
  /** A paid AI part (accent colour). */
  ai: z.boolean(),
  status,
  items: z.array(item).min(1),
});

const link = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string(),
  /** Traces to observability (drawn dashed). */
  trace: z.boolean().optional(),
});

/** On a narrow screen the diagram becomes chains of boxes, one arrow label between steps. */
const flow = z.object({
  title: z.string().min(1),
  steps: z
    .array(z.object({ box: z.string(), arrow: z.string().min(1).optional() }))
    .min(2),
});

export const architectureSchema = z
  .object({
    /** One sentence for the figure caption: the whole diagram in words. */
    summary: z.string().min(1),
    boxes: z.array(box).min(1),
    links: z.array(link),
    flows: z.array(flow).min(1),
  })
  .superRefine(({ boxes, links, flows }, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const ids = new Set<string>();
    for (const b of boxes) {
      if (ids.has(b.id)) fail(`duplicate box id: ${b.id}`);
      ids.add(b.id);
      if (b.status === "planned" && b.items.some((i) => i.status === "live"))
        fail(`${b.id}: a planned box has only planned items`);
    }
    for (const l of links) {
      if (!ids.has(l.from) || !ids.has(l.to))
        fail(`link ${l.from} → ${l.to}: unknown box`);
    }
    // The chains are the narrow-screen diagram: they must not lose or repeat a box.
    const seen = new Map<string, number>();
    for (const f of flows) {
      f.steps.forEach((s, i) => {
        seen.set(s.box, (seen.get(s.box) ?? 0) + 1);
        if (!ids.has(s.box)) fail(`${f.title} → ${s.box}: unknown box`);
        if (i === 0 && s.arrow) fail(`${f.title}: the first step has no arrow`);
        if (i > 0 && !s.arrow)
          fail(
            `${f.title} → ${s.box}: a step after the first has an arrow label`,
          );
      });
    }
    for (const id of ids) {
      const n = seen.get(id) ?? 0;
      if (n === 0) fail(`${id}: not in any flow`);
      if (n > 1) fail(`${id}: in more than one flow step`);
    }
  });

export type Architecture = z.infer<typeof architectureSchema>;
