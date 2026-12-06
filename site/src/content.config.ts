import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

// content/resume.md lives outside site/: one source for the page, the PDF and the chat.
const resume = defineCollection({
  loader: glob({ pattern: "resume.md", base: "../content" }),
  schema: z.object({
    name: z.string(),
    title: z.string(),
    location: z.string(),
    links: z.object({ linkedin: z.url(), github: z.url() }),
    lead: z.string(),
    metrics: z.array(z.object({ value: z.string(), label: z.string() })).min(1),
  }),
});

export const collections = { resume };
