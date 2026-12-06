import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { architectureSchema, type Architecture } from "./architecture";

const read = (file: string) =>
  readFileSync(new URL(`../../../content/${file}`, import.meta.url), "utf8");

describe("content/architecture.json", () => {
  it("matches the schema", () => {
    expect(() =>
      architectureSchema.parse(JSON.parse(read("architecture.json"))),
    ).not.toThrow();
  });
});

// The repo is public: budgets and alert thresholds live only in local docs (PLAN.md).
describe.each(["architecture.json", "pipeline.json"])("content/%s", (file) => {
  it("names no money amounts", () => {
    expect(read(file).match(/\$\s?\d[\d.,]*/g) ?? []).toEqual([]);
  });
});

describe("architectureSchema rules", () => {
  const item = { text: "x", status: "live" as const };
  const box = (
    id: string,
    over: Partial<Architecture["boxes"][number]> = {},
  ) => ({
    id,
    title: id,
    ai: false,
    status: "live",
    items: [item],
    ...over,
  });
  const valid = () => ({
    summary: "A talks to B.",
    boxes: [box("a"), box("b")],
    links: [{ from: "a", to: "b", label: "HTTPS" }],
    flows: [
      {
        title: "Runtime",
        steps: [{ box: "a" }, { box: "b", arrow: "HTTPS" }],
      },
    ],
  });
  const issues = (data: unknown) => {
    const result = architectureSchema.safeParse(data);
    return result.success ? [] : result.error.issues.map((i) => i.message);
  };

  it("accepts a consistent diagram", () => {
    expect(issues(valid())).toEqual([]);
  });

  it("rejects duplicate ids", () => {
    const data = valid();
    data.boxes.push(box("a"));
    expect(issues(data)).toContain("duplicate box id: a");
  });

  it("rejects a live item in a planned box", () => {
    const data = valid();
    data.boxes[1] = box("b", { status: "planned" });
    expect(issues(data)).toContain("b: a planned box has only planned items");
  });

  it("rejects a link to an unknown box", () => {
    const data = valid();
    data.links.push({ from: "a", to: "c", label: "" });
    expect(issues(data)).toContain("link a → c: unknown box");
  });

  it("puts every box in exactly one mobile flow step", () => {
    const missing = valid();
    missing.flows[0].steps.pop();
    expect(issues(missing)).toContain("b: not in any flow");
    const twice = valid();
    twice.flows[0].steps.push({ box: "a", arrow: "back" });
    expect(issues(twice)).toContain("a: in more than one flow step");
  });

  it("labels every arrow of a flow but the first step", () => {
    const data = valid();
    data.flows[0].steps = [{ box: "a", arrow: "x" }, { box: "b" }];
    expect(issues(data)).toEqual(
      expect.arrayContaining([
        "Runtime: the first step has no arrow",
        "Runtime → b: a step after the first has an arrow label",
      ]),
    );
  });
});
