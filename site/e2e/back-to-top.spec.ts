import { expect, test } from "@playwright/test";
import { chat, startChat, stubChatBackend } from "./chat-stub";

const backToTop = (page: import("@playwright/test").Page) =>
  page.getByRole("link", { name: "Back to top" });

test("appears past the first screen and takes the page back to the top", async ({
  page,
}) => {
  await page.goto("/");
  await expect(backToTop(page)).toBeHidden();

  await page.locator("footer").scrollIntoViewIfNeeded();
  await expect(backToTop(page)).toBeVisible();

  await backToTop(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  await expect(backToTop(page)).toBeHidden();
});

test("is on the CV page too", async ({ page }) => {
  await page.goto("/cv/");
  await page
    .getByRole("main")
    .getByRole("heading")
    .last()
    .scrollIntoViewIfNeeded();
  await expect(backToTop(page)).toBeVisible();
});

test("stays under the full-screen phone chat", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the chat goes full screen only on a phone");
  await stubChatBackend(page);
  // The chat sits below the first screen on a phone: starting it shows the button.
  await startChat(page);
  await expect(backToTop(page)).toBeVisible();

  const box = await backToTop(page).boundingBox();
  if (!box) throw new Error("no box for Back to top");
  const onTop = await page.evaluate(
    ([x, y]) =>
      document.elementFromPoint(x, y)?.closest("[data-chat]") !== null,
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(onTop, "the chat covers the button").toBe(true);
  await expect(chat(page)).toBeVisible();
});
