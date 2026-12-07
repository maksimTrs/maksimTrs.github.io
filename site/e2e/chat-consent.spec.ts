import { expect, test, type Page } from "@playwright/test";

// The consent screen behind ?chat=1. Turnstile and the Worker are stubbed: the test checks
// the site's side of the flow, the Worker's side is covered by worker/ Vitest.

const TURNSTILE = /^https:\/\/challenges\.cloudflare\.com\//;
const SESSION = /\/api\/session$/;

/** Stub Turnstile: renders nothing and hands the callback a token at once. */
const turnstileStub = `
  window.turnstile = {
    render(el, opts) {
      window.__turnstile = { action: opts.action, sitekey: opts.sitekey };
      setTimeout(() => opts.callback("stub-turnstile-token"), 0);
      return "widget-1";
    },
    remove() {},
  };
`;

async function stubNetwork(page: Page, sessionStatus = 200) {
  const turnstileRequests: string[] = [];
  const sessionBodies: unknown[] = [];
  await page.route(TURNSTILE, (route) => {
    turnstileRequests.push(route.request().url());
    return route.fulfill({
      contentType: "text/javascript",
      body: turnstileStub,
    });
  });
  await page.route(SESSION, (route) => {
    sessionBodies.push(route.request().postDataJSON());
    return sessionStatus === 200
      ? route.fulfill({
          json: {
            token: "p.s",
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        })
      : route.fulfill({
          status: sessionStatus,
          json: { error: "challenge failed" },
        });
  });
  return { turnstileRequests, sessionBodies };
}

const chat = (page: Page) =>
  page.getByRole("complementary", { name: "Ask about Maksim" });

test("shows the AI notice and loads Turnstile only after Start chat", async ({
  page,
}) => {
  const net = await stubNetwork(page);
  await page.goto("/?chat=1");

  await expect(chat(page)).toContainText("Claude by Anthropic");
  await expect(chat(page)).toContainText("under 16");
  await expect(chat(page)).toContainText("you agree to this. Privacy notice");
  await expect(
    chat(page).getByRole("link", { name: "Privacy notice" }),
  ).toHaveAttribute("href", "/privacy");
  await page.waitForLoadState("networkidle");
  expect(net.turnstileRequests).toEqual([]);

  await chat(page).getByRole("button", { name: "Start chat" }).click();

  await expect(chat(page).getByRole("status")).toHaveText(/session started/i);
  expect(net.turnstileRequests).toHaveLength(1);
  expect(net.sessionBodies).toEqual([
    { turnstileToken: "stub-turnstile-token" },
  ]);
  expect(
    await page.evaluate(
      () => (window as never as { __turnstile: unknown }).__turnstile,
    ),
  ).toMatchObject({ action: "start-chat" });
});

test("reports a refused session and lets the visitor retry", async ({
  page,
}) => {
  await stubNetwork(page, 401);
  await page.goto("/?chat=1");
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await expect(chat(page).getByRole("status")).toHaveText(/couldn.t start/i);
  await expect(
    chat(page).getByRole("button", { name: "Start chat" }),
  ).toBeEnabled();
});

test("loads nothing from Turnstile without ?chat=1", async ({ page }) => {
  const net = await stubNetwork(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(net.turnstileRequests).toEqual([]);
});
