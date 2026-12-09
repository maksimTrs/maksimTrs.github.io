import { getEntry } from "astro:content";
import { parseResumeBody } from "./resume";
import architectureJson from "../../../content/architecture.json";
import pipelineJson from "../../../content/pipeline.json";
import { architectureSchema } from "./architecture";
import { pipelineSchema } from "./pipeline";
import { projectStats } from "./project-stats";
import casesYaml from "../../../evals/cases.yaml?raw";
import redteamYaml from "../../../evals/redteam/redteam.yaml?raw";
import harnessPy from "../../../evals/harness/harness_evals.py?raw";
import lighthouseJson from "../../lighthouserc.json?raw";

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

/** content/architecture.json, validated the same way. */
export function loadArchitecture() {
  return architectureSchema.parse(architectureJson);
}

/** The project's numbers for the head of "Under the hood", counted from the repo. */
export function loadProjectStats() {
  return projectStats({
    cases: casesYaml,
    redteam: redteamYaml,
    harness: harnessPy,
    lighthouse: lighthouseJson,
  });
}
