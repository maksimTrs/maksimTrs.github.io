import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";
import { CV_PDF } from "../src/lib/cv";
import { findPii } from "../test/pii";
import { readResume } from "../test/resume-source";

// Expectations come from content/resume.md: the CV page and its PDF must carry all of it.
const resume = readResume();
const MAX_PAGES = 2;

test("Full CV link opens the CV with every section of resume.md", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .locator("#experience")
    .getByRole("link", { name: "Full CV" })
    .click();

  await expect(page).toHaveURL(/\/cv\/$/);
  await expect(page.locator("main h2")).toHaveText(resume.sections);
  for (const role of resume.experience) {
    await expect(page.locator("main")).toContainText(role.company);
  }
});

test.describe("CV PDF", () => {
  // One browser is enough: the file is the same for every viewport.
  test.skip(
    ({ isMobile }) => isMobile,
    "the PDF does not depend on the viewport",
  );

  test("Download CV gives a 1–2 page PDF with all of resume.md and no personal data", async ({
    page,
  }) => {
    await page.goto("/");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Download CV" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(CV_PDF);

    const pdf = await getDocumentProxy(
      new Uint8Array(await readFile(await download.path())),
    );
    const { totalPages, text } = await extractText(pdf, { mergePages: true });

    expect(totalPages).toBeGreaterThanOrEqual(1);
    expect(totalPages).toBeLessThanOrEqual(MAX_PAGES);
    // Headings are upper-cased by CSS; a text extractor (or an ATS) must still read them as words.
    const lines = text.split("\n").map((line) => line.trim().toLowerCase());
    for (const section of resume.sections) {
      expect(lines, `section "${section}"`).toContain(section.toLowerCase());
    }
    for (const role of resume.experience) {
      expect(text).toContain(role.company);
    }
    expect(findPii(text)).toEqual([]);
  });
});
