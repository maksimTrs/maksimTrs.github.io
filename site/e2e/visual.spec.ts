import { expect, test, type Page } from "@playwright/test";

// Pixels depend on the OS font stack: baselines come from the Playwright Linux image
// (CI e2e job, or `npm run e2e:screenshots` locally), so other platforms skip.
test.skip(
  process.platform !== "linux",
  "baselines are rendered in the Playwright Linux container: npm run e2e:screenshots",
);

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
}

test("home page", async ({ page }) => {
  await open(page, "/");
  await expect(page).toHaveScreenshot("home.webp", { fullPage: true });
});

// ?freeze=1: the GSAP pulses rest mid-edge, so every frame is the same frame.
test("Under the hood: graph and a stage's details", async ({ page }) => {
  await open(page, "/?freeze=1");
  const section = page.locator("#project");
  await section
    .getByRole("button", { name: /show the pipeline and architecture/i })
    .click();
  // The cursor stays where it clicked: park it so no node is in its hover state.
  await page.mouse.move(0, 0);
  await expect(section).toHaveScreenshot("hood-graph.webp");
  await page.locator('[data-node="ci"]').click();
  await page.mouse.move(0, 0);
  await expect(section).toHaveScreenshot("hood-detail.webp");
});

test("CV page", async ({ page }) => {
  await open(page, "/cv/");
  await expect(page).toHaveScreenshot("cv.webp", { fullPage: true });
});

test("CV print layout", async ({ page, isMobile }) => {
  test.skip(isMobile, "print does not depend on the viewport");
  await page.emulateMedia({ media: "print" });
  await open(page, "/cv/");
  await expect(page).toHaveScreenshot("cv-print.webp", { fullPage: true });
});
