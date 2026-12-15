import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";
import { CV_PDF } from "../src/lib/cv";
import { readChatNotes } from "../test/chat-notes-source";
import { CV_EMAIL, findPii } from "../test/pii";
import { readResume } from "../test/resume-source";

// Expectations come from content/resume.md: the CV page and its PDF must carry all of it.
const resume = readResume();
const MAX_PAGES = 2;
// The chat's notes are not part of the CV: neither the pages nor the PDF may carry them.
const notes = readChatNotes();

test("no page of the site carries the chat's notes", async ({ page }) => {
  expect(notes.length).toBeGreaterThan(0);
  for (const path of ["/", "/cv/", "/privacy/"]) {
    await page.goto(path);
    const text = await page.locator("body").innerText();
    for (const note of notes) {
      expect(text, `${path}: ${note}`).not.toContain(note);
    }
  }
});

test("Full CV link opens the CV with every section of resume.md", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .locator("#experience")
    .getByRole("link", { name: "Full CV" })
    .click();

  await expect(page).toHaveURL(/\/cv\/$/);
  await expect(page.getByRole("link", { name: CV_EMAIL })).toHaveAttribute(
    "href",
    `mailto:${CV_EMAIL}`,
  );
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

    const bytes = new Uint8Array(await readFile(await download.path()));
    // Type3 fonts (how Chromium prints a variable font) defeat some ATS parsers.
    expect(Buffer.from(bytes).toString("latin1")).not.toMatch(
      /\/Subtype\s*\/Type3/,
    );
    const pdf = await getDocumentProxy(bytes);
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
    // The contact an ATS looks for; anything else personal stays out.
    expect(text).toContain(CV_EMAIL);
    expect(findPii(text)).toEqual([]);
    for (const note of notes) {
      expect(text, note).not.toContain(note);
    }
  });
});

test("CV PDF: no page ends on a role's heading, cut off from its lines", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the PDF does not depend on the viewport");
  await page.goto("/");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download CV" }).click(),
  ]);
  const pdf = await getDocumentProxy(
    new Uint8Array(await readFile(await download.path())),
  );
  const { text: pages } = await extractText(pdf, { mergePages: false });
  for (const [index, pageText] of pages.slice(0, -1).entries()) {
    const last = pageText.trim().split("\n").at(-1) ?? "";
    for (const role of resume.experience) {
      expect(
        last,
        `page ${String(index + 1)} ends on ${role.company}`,
      ).not.toContain(role.period);
    }
  }
});
