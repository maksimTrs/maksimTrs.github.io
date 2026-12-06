/**
 * Prints /cv from the production build into dist/<CV_PDF>.
 * Run after `astro build`: the PDF is part of the Pages artifact and never lands in git.
 */
import { chromium } from "@playwright/test";
import { preview } from "astro";
import { getDocumentProxy } from "unpdf";
import { CV_PDF } from "../src/lib/cv.ts";

const PORT = 4322; // not the e2e port: both may run on one machine
const MAX_PAGES = 2;

const server = await preview({
  root: ".",
  server: { port: PORT },
  logLevel: "warn",
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${PORT}/cv/`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const pdf = await page.pdf({
    path: `dist/${CV_PDF}`,
    format: "A4",
    printBackground: true,
    preferCSSPageSize: true,
    tagged: true,
    outline: true,
  });
  const { numPages: pages } = await getDocumentProxy(new Uint8Array(pdf));
  console.log(
    `dist/${CV_PDF}: ${pages} page(s), ${Math.round(pdf.length / 1024)} KB`,
  );
  if (pages < 1 || pages > MAX_PAGES) {
    throw new Error(`CV PDF has ${pages} pages, expected 1–${MAX_PAGES}`);
  }
} finally {
  await browser.close();
  await server.stop();
}
