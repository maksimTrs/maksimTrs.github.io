import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { worstCaseCostNusd } from "../src/budget";
import { call, post } from "./call";
import {
  chatRequest,
  freshSession,
  newVisitorIp,
  seedSettings,
} from "./fixtures";
import {
  answerEvents,
  sse,
  stubUpstream,
  WORST_TOKENS,
  type GatewayHandler,
} from "./upstream";

// Every layer of PLAN section 4 trips at its own threshold, and the model is never called
// past a refusal. Thresholds here are fixtures (test/fixtures.ts), not production values.

/** An answer that costs 1 000 nano-dollars: 2 output tokens. */
const cheapAnswer: GatewayHandler = () =>
  sse(
    answerEvents(["ok"], { input: 0, cacheWrite: 0, cacheRead: 0, output: 2 }),
  );

let gateway: ReturnType<typeof stubUpstream>;
/** Model calls made so far: requests that reached the gateway. */
const modelCalls = () => gateway.seen.length;
beforeEach(async () => {
  await seedSettings();
  gateway = stubUpstream(cheapAnswer);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Sends a chat request and reads the answer through, so its cost is booked on return. */
const chat = async (
  token: string,
  opts?: Parameters<typeof chatRequest>[1],
) => {
  const res = await call("/api/chat", chatRequest(token, opts));
  await res.clone().text();
  return res;
};

/** A chat request from `ip` with a session issued to it. */
const chatAs = async (
  ip: string,
  opts: Omit<NonNullable<Parameters<typeof chatRequest>[1]>, "ip"> = {},
) => chat(await freshSession(ip), { ...opts, ip });

/** The request a new visitor sends: its own address and session. */
const asNewVisitor = async () => {
  const ip = newVisitorIp();
  return chatRequest(await freshSession(ip), { ip });
};

describe("message layer (code)", () => {
  it.each([
    ["an empty message", ""],
    ["a blank message", "   "],
    ["a message over 500 characters", "x".repeat(501)],
  ])("refuses %s with 400 and no model call", async (_, message) => {
    const res = await chatAs(newVisitorIp(), {
      message,
    });
    expect(res.status).toBe(400);
    expect(modelCalls()).toBe(0);
  });

  it("accepts exactly 500 characters", async () => {
    const res = await chatAs(newVisitorIp(), {
      message: "x".repeat(500),
    });
    expect(res.status).toBe(200);
    expect(modelCalls()).toBe(1);
  });
});

describe("session layer: messages per hour", () => {
  it("lets the 3rd message through and refuses the 4th with 429", async () => {
    const ip = newVisitorIp();
    const token = await freshSession(ip);
    for (let i = 0; i < 3; i++)
      expect((await chat(token, { ip })).status).toBe(200);
    const res = await chat(token, { ip });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: "rate_limited",
      scope: "session",
    });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(modelCalls()).toBe(3);
  });
});

describe("visitor layer", () => {
  it("refuses the 6th message of the day from one visitor across sessions", async () => {
    const ip = newVisitorIp();
    for (let i = 0; i < 5; i++) {
      expect((await chat(await freshSession(ip), { ip })).status).toBe(200);
    }
    const res = await chat(await freshSession(ip), { ip });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: "rate_limited",
      scope: "visitor",
    });
    expect(modelCalls()).toBe(5);
  });

  it("counts an IPv6 /64 as one visitor", async () => {
    for (let i = 1; i <= 5; i++) {
      const ip = `2001:db8:1:2::${i}`;
      expect((await chat(await freshSession(ip), { ip })).status).toBe(200);
    }
    const res = await chat(await freshSession("2001:db8:1:2:ffff::9"), {
      ip: "2001:db8:1:2:ffff::9",
    });
    expect(res.status).toBe(429);
  });

  it("keeps no IP or user agent in D1, only a hash", async () => {
    const ip = "192.0.2.77";
    await chat(await freshSession(ip), { ip, ua: "Mozilla/5.0 Unique" });
    const { results } = await env.DB.prepare("SELECT key FROM counters").all<{
      key: string;
    }>();
    const keys = results.map((r) => r.key).join("\n");
    expect(keys).not.toContain(ip);
    expect(keys).not.toContain("Mozilla");
  });
});

describe("visitor layer: new sessions per hour", () => {
  const startSession = (ip: string) =>
    post(
      "/api/session",
      { turnstileToken: "tt" },
      { "cf-connecting-ip": ip, "user-agent": "ua" },
    );

  it("issues 2 sessions to one visitor and refuses the 3rd with 429", async () => {
    const ip = newVisitorIp();
    expect((await startSession(ip)).status).toBe(200);
    expect((await startSession(ip)).status).toBe(200);
    const res = await startSession(ip);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: "rate_limited",
      scope: "visitor",
    });
    expect((await startSession(newVisitorIp())).status).toBe(200);
  });
});

describe("Delete conversation does not reset the visitor's limits", () => {
  // A visitor stopped by the session limit deletes the conversation and starts again: the
  // new session gets a fresh session counter, but the visitor's day and session counters
  // stay — delete removes messages only. Thresholds: 3 per session, 5 a day, 2 sessions/hour.
  const headers = (ip: string, token?: string) => ({
    "cf-connecting-ip": ip,
    "user-agent": "ua",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });
  const startSession = (ip: string) =>
    post("/api/session", { turnstileToken: "tt" }, headers(ip));
  const remove = (ip: string, token: string) =>
    post("/api/conversation/delete", {}, headers(ip, token));
  const tokenOf = async (res: Response) =>
    ((await res.json()) as { token: string }).token;

  it("stops the visitor at the day and session limits however often they delete", async () => {
    const ip = newVisitorIp();

    const first = await tokenOf(await startSession(ip));
    for (let i = 0; i < 3; i++)
      expect((await chat(first, { ip })).status).toBe(200);
    expect(await (await chat(first, { ip })).json()).toMatchObject({
      scope: "session",
    });
    expect((await remove(ip, first)).status).toBe(200);

    // The second session: 2 more messages reach the day limit of 5, not 3 more.
    const second = await tokenOf(await startSession(ip));
    for (let i = 0; i < 2; i++)
      expect((await chat(second, { ip })).status).toBe(200);
    const dayLimit = await chat(second, { ip });
    expect(dayLimit.status).toBe(429);
    expect(await dayLimit.json()).toMatchObject({ scope: "visitor" });
    expect((await remove(ip, second)).status).toBe(200);

    // A third session in the hour is refused before any message.
    const third = await startSession(ip);
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ scope: "visitor" });
    expect(modelCalls()).toBe(5);
  });
});

describe("global budget", () => {
  const worst = worstCaseCostNusd();
  const usd = (nusd: number) => (nusd / 1e9).toFixed(9);

  it("pauses for the day once the daily budget cannot cover a worst case", async () => {
    await seedSettings({ budget_day_usd: usd(worst - 1) });
    const res = await chatAs(newVisitorIp());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "paused", until: "day" });
    expect(modelCalls()).toBe(0);
  });

  it("pauses for the month once the monthly budget cannot cover a worst case", async () => {
    await seedSettings({ budget_month_usd: usd(worst - 1) });
    const res = await chatAs(newVisitorIp());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "paused", until: "month" });
    expect(modelCalls()).toBe(0);
  });

  it("books the actual cost and releases the reserve", async () => {
    await env.DB.prepare("DELETE FROM budget").run();
    await chatAs(newVisitorIp());
    const rows = await env.DB.prepare(
      "SELECT spent_nusd, reserved_nusd FROM budget",
    ).all();
    expect(rows.results).toEqual([
      { spent_nusd: 1_000, reserved_nusd: 0 },
      { spent_nusd: 1_000, reserved_nusd: 0 },
    ]);
  });

  it("releases the reserve when the model call fails", async () => {
    await env.DB.prepare("DELETE FROM budget").run();
    gateway.spy.mockRestore();
    gateway = stubUpstream(() => new Response("oops", { status: 500 }));
    const res = await chatAs(newVisitorIp());
    expect(res.status).toBe(502);
    const rows = await env.DB.prepare(
      "SELECT spent_nusd, reserved_nusd FROM budget",
    ).all();
    expect(rows.results).toEqual([
      { spent_nusd: 0, reserved_nusd: 0 },
      { spent_nusd: 0, reserved_nusd: 0 },
    ]);
  });

  it("race: 10 parallel requests with budget for 3 → exactly 3 model calls", async () => {
    await env.DB.prepare("DELETE FROM budget").run();
    await seedSettings({ budget_day_usd: usd(3 * worst + worst - 1) });
    // Every call spends its full worst case and holds until all requests are in flight.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    gateway.spy.mockRestore();
    gateway = stubUpstream(async () => {
      await gate;
      return sse(answerEvents(["ok"], WORST_TOKENS));
    });
    const requests = await Promise.all(
      Array.from({ length: 10 }, async () => await asNewVisitor()),
    );
    const pending = requests.map(async (init) => {
      const res = await call("/api/chat", init);
      await res.text();
      return res;
    });
    await vi.waitFor(() => expect(modelCalls()).toBe(3));
    release();
    const statuses = (await Promise.all(pending)).map((r) => r.status).sort();
    expect(statuses).toEqual([
      200, 200, 200, 503, 503, 503, 503, 503, 503, 503,
    ]);
    expect(modelCalls()).toBe(3);
  });
});

describe("fail-closed settings", () => {
  it.each([
    "session_messages_per_hour",
    "visitor_messages_per_day",
    "visitor_sessions_per_hour",
    "budget_day_usd",
    "budget_month_usd",
  ])("answers 503 without %s, no model call", async (key) => {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
    const res = await chatAs(newVisitorIp());
    expect(res.status).toBe(503);
    expect(modelCalls()).toBe(0);
  });

  it("answers 503 for a malformed threshold", async () => {
    await seedSettings({ budget_day_usd: "lots" });
    expect((await chatAs(newVisitorIp())).status).toBe(503);
  });
});
