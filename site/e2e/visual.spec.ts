import { expect, test, type Page } from "@playwright/test";
import {
  ask,
  chat,
  holdAnswerMidStream,
  startChat,
  stubChatBackend,
  type ChatReply,
} from "./chat-stub";

// Pixels depend on the OS font stack: baselines come from the Playwright Linux image
// (CI e2e job, or `npm run e2e:screenshots` locally), so other platforms skip.
test.skip(
  process.platform !== "linux",
  "baselines are rendered in the Playwright Linux container: npm run e2e:screenshots",
);

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
  // An element screenshot is stitched from viewport frames, so the fixed "Back to top" would
  // land mid-section. Hidden through CSSOM: the CSP blocks the <style> that stylePath injects.
  // back-to-top.spec.ts checks the button itself.
  await page
    .locator("[data-back-to-top]")
    .evaluate((el) => (el.style.display = "none"));
}

test("home page", async ({ page }) => {
  await open(page, "/");
  await expect(page).toHaveScreenshot("home.webp", { fullPage: true });
});

// ?freeze=1: the GSAP pulses rest mid-edge, so every frame is the same frame.
test("Under the hood: graph and a stage's details", async ({ page }) => {
  await open(page, "/?freeze=1");
  const section = page.locator("#project");
  await section
    .getByRole("button", { name: /show the pipeline and architecture/i })
    .click();
  // The cursor stays where it clicked: park it so no node is in its hover state.
  await page.mouse.move(0, 0);
  await expect(section).toHaveScreenshot("hood-graph.webp");
  await page.locator('[data-node="ci"]').click();
  await page.mouse.move(0, 0);
  await expect(section).toHaveScreenshot("hood-detail.webp");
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

test("privacy notice", async ({ page }) => {
  await open(page, "/privacy/");
  await expect(page).toHaveScreenshot("privacy.webp", { fullPage: true });
});

test("404 page", async ({ page }) => {
  await open(page, "/no-such-page");
  await expect(page).toHaveScreenshot("not-found.webp", { fullPage: true });
});

// The chat states of design/mockups/ChatStates, against a stubbed Worker (e2e/chat-stub.ts).
test.describe("chat states", () => {
  test("01 consent", async ({ page }) => {
    await open(page, "/?chat=1");
    await expect(chat(page)).toHaveScreenshot("chat-01-consent.webp");
  });

  test("02 streaming", async ({ page }) => {
    await stubChatBackend(page);
    await holdAnswerMidStream(page, [
      "Ja. Bei EPAM hat er ein Framework mit Java und Playwright ",
      "von Grund auf aufgebaut, und bei JetBrains nutzt er",
    ]);
    await startChat(page);
    await ask(page, "Hat er Erfahrung mit Playwright?");
    await page.getByText("bei JetBrains nutzt er").waitFor();
    await expect(chat(page)).toHaveScreenshot("chat-02-streaming.webp");
  });

  const refusals = {
    "03-not-in-cv": {
      question: "What is his salary expectation?",
      reply: {
        answer: [
          "That isn’t in the CV. You can ask Maksim directly on LinkedIn.",
        ],
      },
      shows: "That isn’t in the CV",
    },
    "04-rate-limited": {
      question: "tell me more",
      reply: {
        status: 429,
        body: { error: "rate_limited", scope: "session" },
        headers: { "retry-after": "240" },
      },
      shows: "You’ve asked a lot",
    },
    "05-daily-limit": {
      question: "What did he do at EPAM?",
      reply: { status: 503, body: { error: "paused", until: "day" } },
      shows: "today’s limit",
    },
    "06-unavailable": {
      question: "What did he do at EPAM?",
      reply: { status: 502, body: { error: "upstream error" } },
      shows: "temporarily unavailable",
    },
  } satisfies Record<
    string,
    { question: string; reply: ChatReply; shows: string }
  >;

  for (const [name, { question, reply, shows }] of Object.entries(refusals)) {
    test(name.replace(/-/g, " "), async ({ page }) => {
      await stubChatBackend(page, { replies: [reply] });
      await startChat(page);
      await ask(page, question);
      await page.getByText(shows).waitFor();
      await expect(chat(page)).toHaveScreenshot(`chat-${name}.webp`);
    });
  }

  test("07 unavailable at start", async ({ page }) => {
    await stubChatBackend(page, { sessionStatus: 503 });
    await open(page, "/?chat=1");
    await chat(page).getByRole("button", { name: "Start chat" }).click();
    await chat(page).getByText("temporarily unavailable").waitFor();
    await expect(chat(page)).toHaveScreenshot(
      "chat-07-unavailable-at-start.webp",
    );
  });
});
