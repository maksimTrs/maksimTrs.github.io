import type { Page } from "@playwright/test";

// The chat's outside world, stubbed: Turnstile and the Worker's three routes. The Worker's own
// behaviour is covered by worker/ Vitest; these stubs answer the way it does.

export const TURNSTILE = /^https:\/\/challenges\.cloudflare\.com\//;
const SESSION = /\/api\/session$/;
const CHAT = /\/api\/chat$/;
const DELETE = /\/api\/conversation\/delete$/;

export const SESSION_TOKEN = "stub.session";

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

/** The event stream of a whole answer, as the Worker sends it; `withheld` ends it as the
 *  Worker does when the answer starts to print the prompt. */
export const answerStream = (chunks: string[], withheld = false) =>
  [
    ...chunks.map(
      (text) => `event: text\ndata: ${JSON.stringify({ text })}\n\n`,
    ),
    withheld
      ? `event: withheld\ndata: {}\n\n`
      : `event: done\ndata: {"stopReason":"end_turn"}\n\n`,
  ].join("");

/** A reply of /api/chat: a streamed answer, or a refusal with its status. */
export type ChatReply =
  | { answer: string[]; withheld?: boolean }
  | { status: number; body: object; headers?: Record<string, string> };

export interface Seen {
  turnstile: string[];
  session: unknown[];
  chat: { authorization: string | null; body: unknown }[];
  deleted: (string | null)[];
}

export async function stubChatBackend(
  page: Page,
  {
    sessionStatus = 200,
    replies = [{ answer: ["Hello", " there."] }] as ChatReply[],
    deleteStatus = 200,
  } = {},
): Promise<Seen> {
  const seen: Seen = { turnstile: [], session: [], chat: [], deleted: [] };
  await page.route(TURNSTILE, (route) => {
    seen.turnstile.push(route.request().url());
    return route.fulfill({
      contentType: "text/javascript",
      body: turnstileStub,
    });
  });
  await page.route(SESSION, (route) => {
    seen.session.push(route.request().postDataJSON());
    return sessionStatus === 200
      ? route.fulfill({
          json: {
            token: SESSION_TOKEN,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        })
      : sessionStatus === 429
        ? route.fulfill({
            status: 429,
            // Too many new sessions from one address, as the Worker answers it.
            headers: {
              "retry-after": "1500",
              "access-control-expose-headers": "retry-after",
            },
            json: { error: "rate_limited", scope: "visitor" },
          })
        : route.fulfill({
            status: sessionStatus,
            // 503 is the kill switch (`chat_enabled = off`), as the Worker answers it.
            json: {
              error: sessionStatus === 503 ? "unavailable" : "challenge failed",
            },
          });
  });
  await page.route(CHAT, (route) => {
    const request = route.request();
    seen.chat.push({
      authorization: request.headers()["authorization"] ?? null,
      body: request.postDataJSON(),
    });
    const reply = replies[Math.min(seen.chat.length, replies.length) - 1];
    if (!reply) throw new Error("no chat reply stubbed");
    return "answer" in reply
      ? route.fulfill({
          contentType: "text/event-stream; charset=utf-8",
          body: answerStream(reply.answer, reply.withheld),
        })
      : route.fulfill({
          status: reply.status,
          json: reply.body,
          // As the Worker sends it: without the expose header the page can't read retry-after.
          headers: {
            "access-control-expose-headers": "retry-after",
            ...reply.headers,
          },
        });
  });
  await page.route(DELETE, (route) => {
    seen.deleted.push(route.request().headers()["authorization"] ?? null);
    return route.fulfill({
      status: deleteStatus,
      json:
        deleteStatus === 200 ? { deleted: 2 } : { error: "session required" },
    });
  });
  return seen;
}

/**
 * Breaks an answer mid-way, as a dropped connection does: the page's fetch of /api/chat gets
 * the first chunks, then the stream errors.
 */
export async function breakAnswerMidStream(page: Page, chunks: string[]) {
  await page.addInitScript(
    (events: string) => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/api/chat")) return realFetch(input, init);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(events));
            setTimeout(() => {
              controller.error(new TypeError("network error"));
            }, 100);
          },
        });
        return Promise.resolve(
          new Response(body, {
            headers: { "content-type": "text/event-stream; charset=utf-8" },
          }),
        );
      };
    },
    answerStream(chunks).replace(/event: done[\s\S]*$/, ""),
  );
}

/**
 * Keeps an answer streaming forever: the page's fetch of /api/chat gets the first chunks of
 * an event stream that never ends (route.fulfill can only send a whole body).
 */
export async function holdAnswerMidStream(page: Page, chunks: string[]) {
  await page.addInitScript(
    (events: string) => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/api/chat")) return realFetch(input, init);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(events));
          },
        });
        return Promise.resolve(
          new Response(body, {
            headers: { "content-type": "text/event-stream; charset=utf-8" },
          }),
        );
      };
    },
    answerStream(chunks).replace(/event: done[\s\S]*$/, ""),
  );
}

export const chat = (page: Page) =>
  page.getByRole("complementary", { name: "Ask about Maksim" });

/** Opens the preview and passes consent; resolves when the question field is there. */
export async function startChat(page: Page) {
  await page.goto("/?chat=1");
  await page.evaluate(() => document.fonts.ready);
  await chat(page).getByRole("button", { name: "Start chat" }).click();
  await chat(page).getByRole("textbox", { name: "Your question" }).waitFor();
}

/** Types a question and sends it. */
export async function ask(page: Page, question: string) {
  await chat(page)
    .getByRole("textbox", { name: "Your question" })
    .fill(question);
  await chat(page).getByRole("button", { name: "Send" }).click();
}
