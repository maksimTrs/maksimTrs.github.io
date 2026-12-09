import { describe, expect, it } from "vitest";
import { readResumeBody } from "../../test/resume-source";
import { earlierSummary, parseResumeBody } from "./resume";

// The real source of truth: the page, the PDF and the chat all read this file.
const body = readResumeBody();

describe("parseResumeBody on content/resume.md", () => {
  const resume = parseResumeBody(body);

  it("lists the H2 sections in document order", () => {
    expect(resume.sections).toEqual([
      "Summary",
      "Work Experience",
      "Projects",
      "Skills",
      "Languages",
      "Certifications",
      "Education",
    ]);
  });

  it("parses every role", () => {
    expect(resume.experience).toHaveLength(7);
  });

  it("parses the current role with its bullets", () => {
    expect(resume.experience[0]).toMatchObject({
      title: "Senior QA Engineer",
      company: "JetBrains",
      period: "07/2024 – present",
      location: "Yerevan, Armenia",
    });
    expect(resume.experience[0]?.bullets).toHaveLength(4);
    expect(resume.experience[0]?.text).toBeUndefined();
  });

  it("keeps the optional project line", () => {
    expect(resume.experience[1]?.project).toBe(
      "a global payment services provider | a cloud security company",
    );
  });

  it("parses a short role written as a paragraph", () => {
    const luxoft = resume.experience.find((role) => role.company === "Luxoft");
    expect(luxoft?.bullets).toEqual([]);
    expect(luxoft?.text).toMatch(/^Bank — sole tester on the project/);
  });

  it("parses skill groups", () => {
    expect(resume.skills).toHaveLength(10);
    expect(resume.skills[0]).toEqual({
      group: "Programming languages",
      items: "Kotlin, Java, TypeScript",
    });
  });
});

describe("earlierSummary", () => {
  it("names earlier companies once, in order, with the overall year span", () => {
    const resume = parseResumeBody(body);

    expect(earlierSummary(resume.experience.slice(2))).toEqual({
      companies: [
        "Lamoda Group",
        "Luxoft",
        "Mercury Development",
        "EPAM Systems",
        "Crackerjacks Testing Laboratory",
      ],
      years: "2015–2022",
    });
  });
});

describe("parseResumeBody on a broken format", () => {
  it("fails loudly when the experience section is missing", () => {
    expect(() => parseResumeBody("## Skills\n\n- **A:** b\n")).toThrow(
      /Work Experience/,
    );
  });

  it("fails loudly when a role has no meta line", () => {
    const broken =
      "## Work Experience\n\n### Tester\n\n- did things\n\n## Skills\n\n- **A:** b\n";
    expect(() => parseResumeBody(broken)).toThrow(/Tester/);
  });
});
