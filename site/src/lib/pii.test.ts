import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findPii } from "../../test/pii";

describe("findPii", () => {
  it.each([
    ["email", "write to jane.doe+cv@example.com"],
    ["phone", "call +374 (91) 123-456"],
    ["date of birth", "Date of birth: 1990"],
    ["date of birth", "15.03.1990"],
  ])("catches %s in %j", (name, text) => {
    expect(findPii(text)).toContain(name);
  });

  it("leaves resume periods and metrics alone", () => {
    expect(
      findPii("07/2024 – present, 06/2015 – 12/2017, ~10–40%, 10+ years"),
    ).toEqual([]);
  });
});

describe("content/resume.md", () => {
  it("has no email, phone or date of birth", () => {
    const source = readFileSync(
      new URL("../../../content/resume.md", import.meta.url),
      "utf8",
    );
    expect(findPii(source)).toEqual([]);
  });
});
