/**
 * Renders the link-preview image: scripts/og-image.html → public/og.png (1200×630), committed.
 * Run again after a change to the name, the title or the lead: `npm run og-image`.
 */
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  await page.goto(pathToFileURL("scripts/og-image.html").href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "public/og.png" });
  console.log("public/og.png: 1200×630");
} finally {
  await browser.close();
}
