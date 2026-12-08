import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { call, post } from "./call";
import {
  chatRequest,
  DEFAULT_IP,
  freshSession,
  newVisitorIp,
  seedSettings,
  visitorOf,
} from "./fixtures";
import {
  answerEvents,
  sse,
  SITEVERIFY,
  stubUpstream,
  type GatewayHandler,
} from "./upstream";

// Owner alerts and the kill switch (docs/alerting.md, section 10): each kind is sent once per
// period, holds numbers only, and `chat_enabled = off` stops the chat before any outside call.

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const QUESTION = "SECRET-QUESTION-TEXT about Maksim";

/** An answer that costs 1 000 000 nano-dollars ($0.001): 8 000 tokens written to the cache. */
const millionNusd: GatewayHandler = () =>
  sse(
    answerEvents(["ok"], {
      input: 0,
      cacheWrite: 8_000,
      cacheRead: 0,
      output: 0,
    }),
  );

let upstream: ReturnType<typeof stubUpstream>;
/** The kind of each message sent: its second line is `<code>kind</code> · time`. */
const kinds = () =>
  upstream.sent.map((m) => /<code>([a-z0-9_]+)<\/code> ·/.exec(m.text)?.[1]);

beforeEach(async () => {
  await seedSettings({
    session_messages_per_hour: "100",
    visitor_messages_per_day: "100",
  });
  await env.DB.batch([
    env.DB.prepare("DELETE FROM alerts"),
    env.DB.prepare("DELETE FROM budget"),
    env.DB.prepare("DELETE FROM counters"),
    env.DB.prepare("DELETE FROM messages"),
  ]);
  upstream = stubUpstream(millionNusd);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs the hourly cron as Cloudflare schedules `0 * * * *`, and waits for it. */
const runCron = async (scheduledTime: number) => {
  const ctx = createExecutionContext();
  await worker.scheduled(
    createScheduledController({ scheduledTime, cron: "0 * * * *" }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
};

/** A chat question from the default visitor, read through to its end. */
const ask = async (message = QUESTION) => {
  const res = await call(
    "/api/chat",
    chatRequest(await freshSession(), { message }),
  );
  await res.clone().text();
  return res;
};

/** Nothing in an alert may identify a visitor or repeat what they wrote. */
async function expectNoPersonalData() {
  const token = await freshSession();
  const visitor = await visitorOf(DEFAULT_IP);
  for (const { text } of upstream.sent) {
    expect(text).not.toContain("SECRET-QUESTION-TEXT");
    expect(text).not.toContain(visitor);
    expect(text).not.toContain(DEFAULT_IP);
    expect(text).not.toContain(token.split(".")[0]);
  }
}

describe("kill switch (chat_enabled)", () => {
  const startSession = () =>
    post(
      "/api/session",
      { turnstileToken: "token-from-widget" },
      { "cf-connecting-ip": newVisitorIp() },
    );
  const siteverifyCalls = () =>
    upstream.spy.mock.calls.filter(
      ([input]) => new Request(input).url === SITEVERIFY,
    ).length;

  it("off: no session is issued and Turnstile is not asked", async () => {
    await seedSettings({ chat_enabled: "off" });
    const res = await startSession();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(siteverifyCalls()).toBe(0);
  });

  it("off: a chat question gets 503 and the model is not called", async () => {
    await seedSettings({ chat_enabled: "off" });
    const res = await ask();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(upstream.seen).toHaveLength(0);
  });

  it("a missing row keeps the chat closed", async () => {
    await seedSettings({ chat_enabled: null });
    expect((await ask()).status).toBe(503);
    expect(upstream.seen).toHaveLength(0);
  });

  it("off: Delete conversation still works", async () => {
    await seedSettings({ chat_enabled: "off" });
    const res = await post(
      "/api/conversation/delete",
      {},
      {
        "cf-connecting-ip": DEFAULT_IP,
        authorization: `Bearer ${await freshSession()}`,
      },
    );
    expect(res.status).toBe(200);
  });

  it("on: the chat answers", async () => {
    expect((await ask()).status).toBe(200);
  });
});

describe("budget alerts", () => {
  it("crossing 50% of the day sends exactly one message", async () => {
    // Cap $0.01: the 5th question at $0.001 each reaches 50%; 3 more stay in the same day.
    await seedSettings({
      session_messages_per_hour: "100",
      visitor_messages_per_day: "100",
      budget_day_usd: "0.01",
    });
    for (let i = 0; i < 4; i++) expect((await ask()).status).toBe(200);
    expect(upstream.sent).toHaveLength(0);
    for (let i = 0; i < 4; i++) expect((await ask()).status).toBe(200);

    expect(kinds()).toEqual(["budget_day_50"]);
    expect(upstream.sent[0]?.chat_id).toBe("4242");
    expect(upstream.sent[0]?.parse_mode).toBe("HTML");
    expect(upstream.sent[0]?.text).toContain("$0.005 из $0.010 (50 %)");
    expect(upstream.sent[0]?.text).toContain("вопросов сохранено: 5");
    await expectNoPersonalData();
  });

  it("80% of the month alerts once, with the 50% alert before it", async () => {
    await seedSettings({
      session_messages_per_hour: "100",
      visitor_messages_per_day: "100",
      budget_month_usd: "0.01",
    });
    for (let i = 0; i < 8; i++) expect((await ask()).status).toBe(200);
    expect(kinds()).toEqual(["budget_month_50", "budget_month_80"]);
  });

  it("a used-up day cap alerts once, however many questions it refuses", async () => {
    // $0.001 is under the reserve of one call: every question is refused.
    await seedSettings({
      session_messages_per_hour: "100",
      visitor_messages_per_day: "100",
      budget_day_usd: "0.001",
    });
    for (let i = 0; i < 3; i++) {
      const res = await ask();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "paused", until: "day" });
    }
    await vi.waitFor(() => expect(kinds()).toEqual(["budget_day_100"]));
    await expectNoPersonalData();
  });
});

describe("upstream errors", () => {
  const revoked: GatewayHandler = () =>
    Response.json(
      {
        type: "error",
        error: { type: "authentication_error", message: "invalid x-api-key" },
      },
      { status: 401, headers: { "request-id": "req_test" } },
    );

  it("a revoked key: 502 to the visitor, one alert per hour", async () => {
    upstream = (vi.restoreAllMocks(), stubUpstream(revoked));
    for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(502);
    await vi.waitFor(() => expect(kinds()).toEqual(["upstream_error"]));
    expect(upstream.sent[0]?.text).toContain("Anthropic, HTTP 401");
    expect(upstream.sent[0]?.text).toContain(
      "authentication_error: invalid x-api-key",
    );
    expect(upstream.sent[0]?.text).toContain("ANTHROPIC_API_KEY");
    await expectNoPersonalData();
  });
});

describe("spike counters", () => {
  const countOf = async (kind: string) =>
    (
      await env.DB.prepare(
        "SELECT COALESCE(SUM(count), 0) AS n FROM counters WHERE key LIKE ?",
      )
        .bind(`stat:${kind}:%`)
        .first<{ n: number }>()
    )?.n;

  it("counts 429 answers in the current hour", async () => {
    await seedSettings({ session_messages_per_hour: "1" });
    const token = await freshSession();
    await call("/api/chat", chatRequest(token));
    for (let i = 0; i < 2; i++) {
      expect((await call("/api/chat", chatRequest(token))).status).toBe(429);
    }
    await vi.waitFor(async () => expect(await countOf("spike_429")).toBe(2));
  });

  it("counts failed Turnstile checks", async () => {
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        success: false,
        "error-codes": ["invalid-input-response"],
      }),
    );
    const res = await post(
      "/api/session",
      { turnstileToken: "forged" },
      { "cf-connecting-ip": newVisitorIp() },
    );
    expect(res.status).toBe(401);
    await vi.waitFor(async () =>
      expect(await countOf("spike_turnstile_fail")).toBe(1),
    );
  });

  describe("an alert the moment the threshold is crossed", () => {
    // Threshold 2 per hour; the session allows one question, then every question is a 429.
    beforeEach(async () => {
      await seedSettings({
        session_messages_per_hour: "1",
        alert_429_per_hour: "2",
      });
    });
    const refusals = async (token: string, n: number) => {
      for (let i = 0; i < n; i++) {
        expect((await call("/api/chat", chatRequest(token))).status).toBe(429);
      }
    };

    it("goes with the refusal that crosses it, without waiting for the cron", async () => {
      const token = await freshSession();
      await call("/api/chat", chatRequest(token));
      await refusals(token, 2);
      await vi.waitFor(async () => expect(await countOf("spike_429")).toBe(2));
      expect(upstream.sent).toHaveLength(0); // at the threshold: not over it yet

      await refusals(token, 1);
      await vi.waitFor(() => expect(kinds()).toEqual(["spike_429"]));
      const text = upstream.sent[0]?.text ?? "";
      expect(text).toContain("за текущий час");
      expect(text).toContain("<b>3</b> (порог 2)");
      await expectNoPersonalData();
    });

    it("is sent once per hour, by neither later refusals nor the cron", async () => {
      const token = await freshSession();
      await call("/api/chat", chatRequest(token));
      await refusals(token, 3);
      await vi.waitFor(() => expect(kinds()).toEqual(["spike_429"]));
      await refusals(token, 3);
      await vi.waitFor(async () => expect(await countOf("spike_429")).toBe(6));

      await runCron(Math.ceil(Date.now() / HOUR_MS) * HOUR_MS);
      // The next hour may be 05:00 UTC, when the cron also sends the daily digest.
      expect(kinds().filter((kind) => kind !== "daily_digest")).toEqual([
        "spike_429",
      ]);
    });
  });
});

describe("the hourly cron", () => {
  /** 2026-12-08 at `hour`:00 UTC, as Cloudflare schedules `0 * * * *`. */
  const at = (hour: number) => Date.UTC(2026, 11, 8, hour);

  const run = runCron;

  /** A counter row as the Worker writes it for the hour that ends at `end`. */
  const stat = (kind: string, end: number, count: number) =>
    env.DB.prepare(
      "INSERT INTO counters (key, count, expires_at) VALUES (?, ?, ?)",
    )
      .bind(`stat:${kind}:${end}`, count, end)
      .run();

  const oldMessage = (now: number) =>
    env.DB.prepare(
      "INSERT INTO messages (sid, role, text, created_at) VALUES ('old', 'user', 'old', ?)",
    )
      .bind(now - 31 * DAY_MS)
      .run();

  const messageCount = async () =>
    (
      await env.DB.prepare("SELECT COUNT(*) AS n FROM messages").first<{
        n: number;
      }>()
    )?.n;

  it("at 14:00: a spike over its threshold alerts, nothing else runs", async () => {
    const now = at(14);
    await stat("spike_429", now, 21);
    await stat("spike_turnstile_fail", now, 20);
    await stat("spike_sessions", now - HOUR_MS, 50); // an earlier hour
    await oldMessage(now);

    await run(now);

    expect(kinds()).toEqual(["spike_429"]);
    expect(upstream.sent[0]?.text).toContain("<b>21</b> (порог 20)");
    // The three hours before it, oldest first: only the earlier spike_sessions row exists.
    expect(upstream.sent[0]?.text).toContain("0 → 0 → 0");
    expect(await messageCount()).toBe(1); // no cleanup outside 05:00
  });

  it("the same spike is not sent twice for one hour", async () => {
    const now = at(14);
    await stat("spike_429", now, 30);
    await run(now);
    await run(now + 60_000);
    expect(kinds()).toEqual(["spike_429"]);
  });

  it("at 05:00: the daily digest, then the cleanup", async () => {
    const now = at(5);
    await stat("spike_429", now - 2 * HOUR_MS, 3);
    await stat("spike_429", now, 4);
    await stat("spike_turnstile_fail", now, 1);
    await oldMessage(now);

    await run(now);

    expect(kinds()).toEqual(["daily_digest"]);
    const digest = upstream.sent[0]?.text ?? "";
    expect(digest).toContain("ответов 429: 7");
    expect(digest).toContain("отказов Turnstile: 1");
    expect(digest).toContain("<b>Чат:</b> включён");
    expect(await messageCount()).toBe(0);
    const left = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM counters",
    ).first<{ n: number }>();
    expect(left?.n).toBe(0); // read by the digest, then removed
  });

  it("the digest says when the chat is switched off", async () => {
    await seedSettings({ chat_enabled: "off" });
    await run(at(5));
    expect(upstream.sent[0]?.text).toContain("ВЫКЛЮЧЕН");
  });

  it("without spike thresholds the checks are skipped, the digest still goes", async () => {
    await seedSettings({ alert_429_per_hour: null });
    await stat("spike_429", at(5), 500);
    await run(at(5));
    expect(kinds()).toEqual(["daily_digest"]);
  });
});
