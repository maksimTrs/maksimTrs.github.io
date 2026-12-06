import { getEntry } from "astro:content";
import { parseResumeBody } from "./resume";
import pipelineJson from "../../../content/pipeline.json";
import { pipelineSchema } from "./pipeline";

/** Frontmatter (validated by the collection schema) + structured body of content/resume.md. */
export async function loadResume() {
  const entry = await getEntry("resume", "resume");
  if (!entry?.body) {
    throw new Error("content/resume.md: not found or empty");
  }
  return { ...entry.data, ...parseResumeBody(entry.body) };
}

/** content/pipeline.json, validated: a broken graph fails the build, not the page. */
export function loadPipeline() {
  return pipelineSchema.parse(pipelineJson);
}
