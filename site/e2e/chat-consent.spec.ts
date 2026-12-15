import { expect, test } from "@playwright/test";
import { chat, stubChatBackend } from "./chat-stub";

// The consent screen (?chat=1 shows it even with CHAT_PUBLIC=false). Turnstile and the Worker are stubbed: the test checks
// the site's side of the flow, the Worker's side is covered by worker/ Vitest.

test("shows the AI notice and loads Turnstile only after Start chat", async ({
  page,
}) => {
  const seen = await stubChatBackend(page);
  await page.goto("/?chat=1");

  await expect(chat(page)).toContainText("Claude by Anthropic");
  await expect(chat(page)).toContainText("under 16");
  await expect(chat(page)).toContainText("you agree to this. Privacy notice");
  const privacy = chat(page).getByRole("link", { name: "Privacy notice" });
  await expect(privacy).toHaveAttribute("href", "/privacy");
  // Read mid-consent: a new tab keeps the chat where it was.
  await expect(privacy).toHaveAttribute("target", "_blank");
  await expect(chat(page).getByRole("textbox")).toBeHidden();
  await page.waitForLoadState("networkidle");
  expect(seen.turnstile).toEqual([]);

  await chat(page).getByRole("button", { name: "Start chat" }).click();

  await expect(
    chat(page).getByRole("textbox", { name: "Your question" }),
  ).toBeFocused();
  await expect(
    chat(page).getByRole("button", { name: "Delete conversation" }),
  ).toBeVisible();
  expect(seen.turnstile).toHaveLength(1);
  expect(seen.session).toEqual([{ turnstileToken: "stub-turnstile-token" }]);
  expect(
    await page.evaluate(
      () => (window as never as { __turnstile: unknown }).__turnstile,
    ),
  ).toMatchObject({ action: "start-chat" });
});

test("reports a refused session and lets the visitor retry", async ({
  page,
}) => {
  await stubChatBackend(page, { sessionStatus: 401 });
  await page.goto("/?chat=1");
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await expect(chat(page).getByRole("status")).toHaveText(/couldn.t start/i);
  await expect(chat(page).getByRole("status")).toHaveAttribute(
    "data-tone",
    "error",
  );
  await expect(
    chat(page).getByRole("button", { name: "Start chat" }),
  ).toBeEnabled();
});

test("a switched-off chat says 'temporarily unavailable' at Start chat", async ({
  page,
}) => {
  await stubChatBackend(page, { sessionStatus: 503 });
  await page.goto("/?chat=1");
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await expect(chat(page).getByRole("status")).toContainText(
    "temporarily unavailable",
  );
  // Marked as a problem, not the grey footnote it once was.
  await expect(chat(page).getByRole("status")).toHaveAttribute(
    "data-tone",
    "error",
  );
});

test("too many new chats from one address say when to come back", async ({
  page,
}) => {
  await stubChatBackend(page, { sessionStatus: 429 });
  await page.goto("/?chat=1");
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await expect(chat(page).getByRole("status")).toHaveText(
    /too many new chats.*available again in 25 min/i,
  );
  await expect(chat(page).getByRole("status")).toHaveAttribute(
    "data-tone",
    "warn",
  );
});

test("loads nothing from Turnstile before Start chat", async ({ page }) => {
  const seen = await stubChatBackend(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(seen.turnstile).toEqual([]);
});
