import { expect, test } from "@playwright/test";
import { earlierSummary } from "../src/lib/resume";
import { readResume } from "../test/resume-source";

// Expectations come from content/resume.md, not from strings copied into the test.
const resume = readResume();
const SHOWN_ROLES = 2;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("shows the latest roles in full and folds the rest into one line", async ({
  page,
}) => {
  const experience = page.locator("#experience");

  for (const role of resume.experience.slice(0, SHOWN_ROLES)) {
    const article = experience.locator("article", { hasText: role.period });
    await expect(article.getByRole("heading", { level: 3 })).toHaveText(
      role.title,
    );
    await expect(article).toContainText(role.company);
    for (const bullet of role.bullets) {
      await expect(article).toContainText(bullet);
    }
  }

  const earlier = earlierSummary(resume.experience.slice(SHOWN_ROLES));
  const earlierLine = experience.getByText(/^Earlier:/);
  for (const company of earlier.companies) {
    await expect(earlierLine).toContainText(company);
  }
  await expect(earlierLine).toContainText(earlier.years);
});

test("lists every skill group", async ({ page }) => {
  const skills = page.locator("#skills");
  await expect(skills.locator("dt")).toHaveText(
    resume.skills.map((skill) => skill.group),
  );
  for (const skill of resume.skills) {
    await expect(skills).toContainText(skill.items);
  }
});

for (const section of ["Experience", "Skills"]) {
  test(`menu link "${section}" scrolls to its section`, async ({ page }) => {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: section })
      .click();
    await expect(
      page.getByRole("heading", { level: 2, name: section }),
    ).toBeInViewport();
  });
}

test("shows location and profile links on the first screen", async ({
  page,
}) => {
  const masthead = page.locator(".masthead");
  const footer = page.locator("footer");
  // The footer has carried these since 1.4: the masthead must repeat them, not drift from them.
  const footerText = (await footer.locator("span").first().textContent()) ?? "";
  const location = footerText.split("·").at(-1)?.trim() ?? "";
  expect(location).not.toBe("");
  await expect(masthead).toContainText(location);

  for (const name of ["LinkedIn", "GitHub"]) {
    const link = masthead.getByRole("link", { name });
    await expect(link).toBeInViewport();
    const href = await footer.getByRole("link", { name }).getAttribute("href");
    expect(href).toBeTruthy();
    await expect(link).toHaveAttribute("href", href ?? "");
  }
});

test("opens profile links in a new tab and says so", async ({ page }) => {
  for (const scope of [page.locator(".masthead"), page.locator("footer")]) {
    for (const name of ["LinkedIn", "GitHub"]) {
      const link = scope.getByRole("link", { name });
      await expect(link).toHaveAccessibleName(`${name} (opens in a new tab)`);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  }
  // Pages of this site stay in the same tab.
  await expect(
    page.locator("footer").getByRole("link", { name: "Privacy" }),
  ).not.toHaveAttribute("target", "_blank");
});

test("has no horizontal scroll", async ({ page }) => {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
