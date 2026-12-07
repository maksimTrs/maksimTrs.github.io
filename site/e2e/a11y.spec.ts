import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ask, startChat, stubChatBackend } from "./chat-stub";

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

for (const path of ["/", "/cv/", "/privacy/"]) {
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

// After consent: an answer, then a locked field after a rate limit.
test("chat conversation has no WCAG A/AA violations", async ({ page }) => {
  await stubChatBackend(page, {
    replies: [
      { answer: ["He builds test automation."] },
      {
        status: 429,
        body: { error: "rate_limited", scope: "session" },
        headers: { "retry-after": "120" },
      },
    ],
  });
  await startChat(page);
  await ask(page, "What does he do?");
  await page.getByText("He builds test automation.").waitFor();
  await expectNoViolations(page);
  await ask(page, "More?");
  await page.getByText("You’ve asked a lot").waitFor();
  await expectNoViolations(page);
});
