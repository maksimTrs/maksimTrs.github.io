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
