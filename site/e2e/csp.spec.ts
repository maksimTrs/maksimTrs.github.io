import { expect, test, type Page } from "@playwright/test";
import { ask, chat, startChat, stubChatBackend } from "./chat-stub";

// PLAN stage 7: every page carries a Content-Security-Policy <meta> (GitHub Pages sets no
// headers), and nothing the site does trips it: the bundled scripts, GSAP loaded on demand,
// Turnstile and the chat backend. A violation is caught by the browser's own event.

/** Records each CSP violation on the page from its first script on. */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { cspViolations: string[] }).cspViolations = seen;
    document.addEventListener("securitypolicyviolation", (e) => {
      seen.push(`${e.effectiveDirective} ← ${e.blockedURI || "inline"}`);
    });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { cspViolations: string[] }).cspViolations,
    );
}

for (const path of ["/", "/cv", "/privacy"]) {
  test(`${path}: the policy precedes every script and style, nothing violates it`, async ({
    page,
  }) => {
    const violations = await watchViolations(page);
    await page.goto(path);
    const first = await page.evaluate(
      () =>
        document.head.querySelector(
          'meta[http-equiv], script, style, link[rel="stylesheet"]',
        )?.outerHTML,
    );
    expect(first).toMatch(/^<meta http-equiv="content-security-policy"/);
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });
}

test("Under the hood with its animation, and a chat turn: no violation", async ({
  page,
}) => {
  const violations = await watchViolations(page);
  await stubChatBackend(page, { replies: [{ answer: ["Hello", " there."] }] });
  await page.goto("/?chat=1");
  await page.getByRole("button", { name: /Show the pipeline/ }).click();
  await expect(
    page.getByRole("heading", { name: "Architecture" }),
  ).toBeVisible();
  await startChat(page);
  await ask(page, "Hi");
  await expect(chat(page)).toContainText("Hello there.");
  await page.waitForLoadState("networkidle");
  expect(await violations()).toEqual([]);
});

test("an injected inline script is blocked", async ({ page }) => {
  const violations = await watchViolations(page);
  await page.goto("/");
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.injected = true";
    document.body.append(script);
  });
  expect(
    await page.evaluate(() => (window as { injected?: boolean }).injected),
  ).toBeUndefined();
  expect(await violations()).toEqual(["script-src-elem ← inline"]);
});
