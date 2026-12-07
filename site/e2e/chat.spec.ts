import { expect, test } from "@playwright/test";
import {
  ask,
  chat,
  SESSION_TOKEN,
  startChat,
  stubChatBackend,
} from "./chat-stub";

// The conversation after consent, against a stubbed Worker: how answers and each refusal of
// /api/chat reach the visitor (design/mockups/ChatStates), and "Delete conversation".

const input = (page: Parameters<typeof chat>[0]) =>
  chat(page).getByRole("textbox", { name: "Your question" });
const log = (page: Parameters<typeof chat>[0]) =>
  chat(page).getByRole("log", { name: "Conversation" });

test("streams the answer in as plain text, with the session token", async ({
  page,
}) => {
  const seen = await stubChatBackend(page, {
    replies: [
      { answer: ["Yes — ", "<img src=x onerror=alert(1)>", " Playwright."] },
    ],
  });
  await startChat(page);
  await ask(page, "Hat er Erfahrung mit Playwright?");

  await expect(log(page)).toContainText("Hat er Erfahrung mit Playwright?");
  await expect(log(page)).toContainText(
    "Yes — <img src=x onerror=alert(1)> Playwright.",
  );
  await expect(log(page).locator("img")).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
  expect(seen.chat).toEqual([
    {
      authorization: `Bearer ${SESSION_TOKEN}`,
      body: { message: "Hat er Erfahrung mit Playwright?" },
    },
  ]);
});

test("a suggested question is asked with one click", async ({ page }) => {
  const seen = await stubChatBackend(page);
  await startChat(page);
  await chat(page)
    .getByRole("button", { name: "How is this site tested?" })
    .click();
  await expect(log(page)).toContainText("Hello there.");
  expect(seen.chat.map((c) => c.body)).toEqual([
    { message: "How is this site tested?" },
  ]);
});

test("429 locks the field with a timer from retry-after", async ({ page }) => {
  await stubChatBackend(page, {
    replies: [
      {
        status: 429,
        body: { error: "rate_limited", scope: "session" },
        headers: { "retry-after": "181" },
      },
    ],
  });
  await startChat(page);
  await ask(page, "tell me more");
  await expect(log(page)).toContainText("You’ve asked a lot in a short time");
  await expect(input(page)).toBeDisabled();
  await expect(input(page)).toHaveAttribute(
    "placeholder",
    "Available again in 4 min",
  );
  await expect(chat(page).getByRole("button", { name: "Send" })).toBeDisabled();
  await expect(
    chat(page).getByRole("button", { name: "How is this site tested?" }),
  ).toBeDisabled();
});

for (const [until, text, placeholder] of [
  ["day", "today’s limit", "Back tomorrow"],
  ["month", "this month’s limit", "Back next month"],
] as const) {
  test(`a ${until} pause locks the field: "${placeholder}"`, async ({
    page,
  }) => {
    await stubChatBackend(page, {
      replies: [{ status: 503, body: { error: "paused", until } }],
    });
    await startChat(page);
    await ask(page, "Hi");
    await expect(log(page)).toContainText(text);
    await expect(input(page)).toHaveAttribute("placeholder", placeholder);
    await expect(input(page)).toBeDisabled();
  });
}

test("an upstream failure shows 'temporarily unavailable' and keeps the field open", async ({
  page,
}) => {
  await stubChatBackend(page, {
    replies: [
      { status: 502, body: { error: "upstream error" } },
      { answer: ["Back again."] },
    ],
  });
  await startChat(page);
  await ask(page, "Hi");
  await expect(log(page)).toContainText("temporarily unavailable");
  await expect(log(page)).not.toContainText("tomorrow");
  await expect(input(page)).toBeEnabled();
  await ask(page, "Hi again");
  await expect(log(page)).toContainText("Back again.");
});

test("an expired session sends the visitor back to Start chat", async ({
  page,
}) => {
  await stubChatBackend(page, {
    replies: [{ status: 401, body: { error: "session required" } }],
  });
  await startChat(page);
  await ask(page, "Hi");
  await expect(
    chat(page).getByRole("button", { name: "Start chat" }),
  ).toBeVisible();
  await expect(chat(page).getByRole("status")).toHaveText(/session has ended/);
  await expect(input(page)).toBeHidden();
});

test("Delete conversation removes it on the server and returns to consent", async ({
  page,
}) => {
  const seen = await stubChatBackend(page);
  await startChat(page);
  await ask(page, "Hi");
  await expect(log(page)).toContainText("Hello there.");

  await chat(page).getByRole("button", { name: "Delete conversation" }).click();

  expect(seen.deleted).toEqual([`Bearer ${SESSION_TOKEN}`]);
  await expect(chat(page).getByRole("status")).toHaveText(
    "Conversation deleted.",
  );
  await expect(
    chat(page).getByRole("button", { name: "Start chat" }),
  ).toBeVisible();
  await expect(log(page)).toBeHidden();
  await expect(chat(page)).not.toContainText("Hello there.");
});

test("desktop: the chat widens over the profile and goes back", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the phone layout goes full screen instead");
  await stubChatBackend(page);
  await startChat(page);
  const lead = page.locator(".lead");
  await expect(lead).toBeHidden();
  await chat(page)
    .getByRole("button", { name: /back to profile/i })
    .click();
  await expect(lead).toBeVisible();
  await input(page).focus();
  await expect(lead).toBeHidden();
});

test("phone: the chat fills the screen while asking", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "desktop widens the chat instead");
  await stubChatBackend(page);
  await startChat(page);
  const box = await chat(page).boundingBox();
  const viewport = page.viewportSize();
  expect(box).toMatchObject({ x: 0, y: 0, width: viewport?.width });
  expect(box?.height).toBe(viewport?.height);
  await chat(page)
    .getByRole("button", { name: /back to profile/i })
    .click();
  expect((await chat(page).boundingBox())?.y).toBeGreaterThan(0);
});
