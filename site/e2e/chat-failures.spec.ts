import { expect, test, type Page } from "@playwright/test";
import {
  ask,
  breakAnswerMidStream,
  chat,
  startChat,
  stubChatBackend,
  TURNSTILE,
} from "./chat-stub";

// What a visitor meets off the happy path, outside the Worker's own refusals (chat.spec.ts):
// a dropped connection, no connection, a browser Turnstile cannot run, the phone's Back
// gesture and Escape.

const log = (page: Page) =>
  chat(page).getByRole("log", { name: "Conversation" });
const lead = (page: Page) => page.locator(".lead");

test("a connection dropped mid-answer keeps what came, without the typing cursor", async ({
  page,
}) => {
  await breakAnswerMidStream(page, ["Half of an ", "answer"]);
  await stubChatBackend(page);
  await startChat(page);
  await ask(page, "Hi");

  await expect(log(page)).toContainText("temporarily unavailable");
  const answer = log(page).locator(".answer");
  await expect(answer).toHaveText("Half of an answer");
  await expect(answer).not.toHaveClass(/streaming/);
  await expect(
    chat(page).getByRole("textbox", { name: "Your question" }),
  ).toBeEnabled();

  // The partial answer is part of the conversation a reload brings back.
  await page.reload();
  await expect(log(page).locator(".answer")).toHaveText("Half of an answer");
});

test("no connection says so, not 'unavailable'", async ({ page, context }) => {
  await stubChatBackend(page);
  await startChat(page);
  await context.setOffline(true);
  await page.unroute(/\/api\/chat$/);
  await ask(page, "Hi");
  await expect(log(page)).toContainText("You seem to be offline");
  await expect(log(page)).not.toContainText("temporarily unavailable");
});

test("no connection at Start chat says so", async ({ page, context }) => {
  await stubChatBackend(page);
  await page.goto("/?chat=1");
  await context.setOffline(true);
  // A stubbed route answers even offline: only the real request fails.
  await page.unroute(/\/api\/session$/);
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await expect(chat(page).getByRole("status")).toContainText(
    "You seem to be offline",
  );
});

test("a browser Turnstile cannot run gets an answer, not an endless check", async ({
  page,
}) => {
  await stubChatBackend(page);
  // Registered last, so it wins over the stub's Turnstile.
  await page.route(TURNSTILE, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = {
        render(el, opts) { setTimeout(() => opts["unsupported-callback"](), 0); return "w"; },
        remove() {},
      };`,
    }),
  );
  await page.goto("/?chat=1");
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  const status = chat(page).getByRole("status");
  await expect(status).toContainText("try another browser");
  await expect(status).toHaveAttribute("data-tone", "error");
  await expect(
    chat(page).getByRole("button", { name: "Start chat" }),
  ).toBeEnabled();
});

test.describe("phone: Back", () => {
  test.skip(({ isMobile }) => !isMobile, "only the phone chat is a screen");

  test("closes the full-screen chat instead of leaving the site", async ({
    page,
  }) => {
    await page.goto("/privacy/");
    await stubChatBackend(page);
    await startChat(page);
    await expect(chat(page)).toHaveAttribute("data-fullscreen");

    await page.goBack();
    await expect(chat(page)).not.toHaveAttribute("data-fullscreen");
    expect(new URL(page.url()).pathname).toBe("/");

    // The next Back leaves, as before the chat opened.
    await page.goBack();
    expect(new URL(page.url()).pathname).toBe("/privacy/");
  });

  test("Back to profile leaves no extra step in the history", async ({
    page,
  }) => {
    await page.goto("/privacy/");
    await stubChatBackend(page);
    await startChat(page);
    await chat(page)
      .getByRole("button", { name: /back to profile/i })
      .click();
    await expect(chat(page)).not.toHaveAttribute("data-fullscreen");

    await page.goBack();
    expect(new URL(page.url()).pathname).toBe("/privacy/");
  });

  test("after a reload one Back still closes the chat", async ({ page }) => {
    await page.goto("/privacy/");
    await stubChatBackend(page);
    await startChat(page);
    await page.reload();
    await expect(chat(page)).toHaveAttribute("data-fullscreen");

    await page.goBack();
    await expect(chat(page)).not.toHaveAttribute("data-fullscreen");
    await page.goBack();
    expect(new URL(page.url()).pathname).toBe("/privacy/");
  });
});

test("desktop: Escape narrows the chat, typing widens it again", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the phone closes with Back");
  await stubChatBackend(page);
  await startChat(page);
  await expect(lead(page)).toBeHidden();

  await page.keyboard.press("Escape");
  await expect(lead(page)).toBeVisible();

  await page.keyboard.type("x");
  await expect(lead(page)).toBeHidden();
});
