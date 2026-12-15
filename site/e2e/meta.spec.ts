import { expect, test } from "@playwright/test";

// What a shared link and a mistyped address show: link previews (Open Graph, the cards of
// LinkedIn, Telegram, Slack) and the site's own 404 page.

const SITE = "https://maksimtrs.github.io";
const PAGES = ["/", "/cv/", "/privacy/"];

const meta = (page: import("@playwright/test").Page, key: string) =>
  page
    .locator(`meta[property="${key}"], meta[name="${key}"]`)
    .getAttribute("content");

for (const path of PAGES) {
  test(`${path} has a link preview: title, description, image`, async ({
    page,
  }) => {
    await page.goto(path);
    expect(await meta(page, "og:title")).toBe(await page.title());
    expect(await meta(page, "og:description")).toBe(
      await meta(page, "description"),
    );
    expect(await meta(page, "og:type")).toBe("website");
    expect(await meta(page, "og:url")).toBe(`${SITE}${path}`);
    expect(await meta(page, "twitter:card")).toBe("summary_large_image");
    // Crawlers fetch the image on their own: the URL must be absolute.
    expect(await meta(page, "og:image")).toBe(`${SITE}/og.png`);
  });
}

test("the preview image is a 1200×630 PNG", async ({ request }) => {
  const res = await request.get("/og.png");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");
  const png = await res.body();
  // IHDR: width and height, big-endian, right after the signature and the chunk header.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

test("a mistyped address gets the site's 404 page with a way back", async ({
  page,
}) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /page not found/i,
  );
  // A short page: the footer sits at the bottom of the screen, not mid-way.
  const footer = await page.locator("footer").boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(Math.round((footer?.y ?? 0) + (footer?.height ?? 0))).toBe(height);

  await page.getByRole("link", { name: /back to the site/i }).click();
  await expect(page).toHaveURL(/\/$/);
});
