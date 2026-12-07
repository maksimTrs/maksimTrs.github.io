import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// WCAG 2.2 A/AA: the rules a recruiter's screen reader or keyboard actually depends on.
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();
  // Rule id, impact and offending selectors: enough to fix it from the CI annotation.
  expect(
    violations.map((v) => ({
      rule: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    })),
  ).toEqual([]);
}

for (const path of ["/", "/cv/"]) {
  test(`${path} has no WCAG A/AA violations`, async ({ page }) => {
    await page.goto(path);
    await expectNoViolations(page);
  });
}

// Collapsed content is skipped by axe: check the open graph and a stage's details too.
test("Under the hood, open, has no WCAG A/AA violations", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: /show the pipeline and architecture/i })
    .click();
  await expectNoViolations(page);
  await page.locator("[data-node]").first().click();
  await expectNoViolations(page);
});

// The consent screen is hidden without ?chat=1, so axe would skip it on "/".
test("chat consent screen has no WCAG A/AA violations", async ({ page }) => {
  await page.goto("/?chat=1");
  await expectNoViolations(page);
});
