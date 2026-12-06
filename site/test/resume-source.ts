import { readFileSync } from "node:fs";
import { parseResumeBody } from "../src/lib/resume";

/** Body of content/resume.md (frontmatter stripped) — what tests compare the site against. */
export function readResumeBody(): string {
  const source = readFileSync(
    new URL("../../content/resume.md", import.meta.url),
    "utf8",
  );
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

export function readResume() {
  return parseResumeBody(readResumeBody());
}
