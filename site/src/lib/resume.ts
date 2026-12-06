/**
 * Structured view of the body of content/resume.md.
 *
 * Contract with the file's format (fails loudly on drift instead of rendering a half-empty page):
 * - sections are `## Title`;
 * - in `## Work Experience`, each role is `### Title`, then an italic meta line
 *   `*Company | period | location*`, an optional italic `*Project: ...*` line,
 *   then a bullet list or a plain paragraph;
 * - in `## Skills`, each item is `- **Group:** items`.
 */
import type { List, ListItem, Paragraph, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";

export interface Role {
  title: string;
  company: string;
  period: string;
  location: string;
  project?: string;
  bullets: string[];
  text?: string;
}

export interface SkillGroup {
  group: string;
  items: string;
}

export interface Resume {
  sections: string[];
  experience: Role[];
  skills: SkillGroup[];
}

const EXPERIENCE = "Work Experience";
const SKILLS = "Skills";
const PROJECT_PREFIX = "Project:";

export function parseResumeBody(markdown: string): Resume {
  const sections = splitSections(fromMarkdown(markdown));
  return {
    sections: [...sections.keys()],
    experience: parseExperience(requireSection(sections, EXPERIENCE)),
    skills: parseSkills(requireSection(sections, SKILLS)),
  };
}

/** Companies before the roles shown in full, each once, and the year span they cover. */
export function earlierSummary(roles: Role[]): {
  companies: string[];
  years: string;
} {
  const companies = [...new Set(roles.map((role) => role.company))];
  const years = roles
    .flatMap((role) => role.period.match(/\d{4}/g) ?? [])
    .map(Number);
  return { companies, years: `${Math.min(...years)}–${Math.max(...years)}` };
}

function splitSections(tree: Root): Map<string, RootContent[]> {
  const sections = new Map<string, RootContent[]>();
  let current: RootContent[] | undefined;
  for (const node of tree.children) {
    if (node.type === "heading" && node.depth === 2) {
      current = [];
      sections.set(toString(node), current);
    } else if (current && node.type !== "thematicBreak") {
      current.push(node);
    }
  }
  return sections;
}

function requireSection(
  sections: Map<string, RootContent[]>,
  title: string,
): RootContent[] {
  const nodes = sections.get(title);
  if (!nodes) {
    throw new Error(`content/resume.md: section "## ${title}" not found`);
  }
  return nodes;
}

function parseExperience(nodes: RootContent[]): Role[] {
  const roles: Role[] = [];
  let i = 0;
  while (i < nodes.length) {
    const heading = nodes[i];
    if (heading?.type !== "heading" || heading.depth !== 3) {
      i += 1;
      continue;
    }
    const title = toString(heading);
    const body: RootContent[] = [];
    for (i += 1; i < nodes.length && nodes[i]?.type !== "heading"; i += 1) {
      body.push(nodes[i] as RootContent);
    }
    roles.push(parseRole(title, body));
  }
  return roles;
}

function parseRole(title: string, body: RootContent[]): Role {
  const [metaNode, ...rest] = body;
  const meta = italicLines(metaNode);
  const [company, period, location] = (meta[0] ?? "")
    .split("|")
    .map((part) => part.trim());
  if (!company || !period || !location) {
    throw new Error(
      `content/resume.md: role "${title}" needs a meta line "*Company | period | location*"`,
    );
  }

  const projectLine = meta.find((line) => line.startsWith(PROJECT_PREFIX));
  const list = rest.find((node): node is List => node.type === "list");
  const paragraphs = rest.filter(
    (node): node is Paragraph => node.type === "paragraph",
  );

  return {
    title,
    company,
    period,
    location,
    ...(projectLine && {
      project: projectLine.slice(PROJECT_PREFIX.length).trim(),
    }),
    bullets: list ? list.children.map((item) => toString(item)) : [],
    ...(paragraphs.length > 0 && {
      text: paragraphs.map((p) => toString(p)).join("\n\n"),
    }),
  };
}

/** Text of each emphasis (`*...*`) inside a paragraph; the meta and project lines are emphasis. */
function italicLines(node: RootContent | undefined): string[] {
  if (node?.type !== "paragraph") {
    return [];
  }
  return node.children
    .filter((child) => child.type === "emphasis")
    .map((child) => toString(child));
}

function parseSkills(nodes: RootContent[]): SkillGroup[] {
  const list = nodes.find((node): node is List => node.type === "list");
  return (list?.children ?? []).map(parseSkill);
}

function parseSkill(item: ListItem): SkillGroup {
  const text = toString(item);
  const separator = text.indexOf(":");
  if (separator === -1) {
    throw new Error(
      `content/resume.md: skill "${text}" needs the form "**Group:** items"`,
    );
  }
  return {
    group: text.slice(0, separator).trim(),
    items: text.slice(separator + 1).trim(),
  };
}
