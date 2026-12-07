import { expect, test } from "@playwright/test";

// CHAT_PUBLIC is false in this build (the default): the chat stays hidden from visitors
// until stage 7; `?chat=1` shows it to the owner and to previews.

test("hides the chat preview without ?chat=1", async ({ page }) => {
  await page.goto("/");
  const chat = page.getByRole("complementary", { name: "Ask about Maksim" });
  await expect(chat.getByText("Coming soon")).toBeVisible();
  await expect(chat.locator("[data-chat-preview]")).toBeHidden();
});

test("shows the chat preview with ?chat=1", async ({ page }) => {
  await page.goto("/?chat=1");
  const chat = page.getByRole("complementary", { name: "Ask about Maksim" });
  await expect(chat.locator("[data-chat-preview]")).toBeVisible();
  await expect(chat.getByText("Coming soon")).toBeHidden();
});
