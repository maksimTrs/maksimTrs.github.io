import { expect, test } from "@playwright/test";

// CHAT_PUBLIC is true in this build (the default since stage 7): every visitor gets the
// chat. `?chat=1` keeps working, for a build with CHAT_PUBLIC=false.

test("shows the chat to every visitor, without ?chat=1", async ({ page }) => {
  await page.goto("/");
  const chat = page.getByRole("complementary", { name: "Ask about Maksim" });
  await expect(chat.locator("[data-chat-gate]")).toBeVisible();
  await expect(chat.getByText("Coming soon")).toBeHidden();
});

test("shows the chat preview with ?chat=1", async ({ page }) => {
  await page.goto("/?chat=1");
  const chat = page.getByRole("complementary", { name: "Ask about Maksim" });
  await expect(chat.locator("[data-chat-gate]")).toBeVisible();
  await expect(chat.getByText("Coming soon")).toBeHidden();
});
