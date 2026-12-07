import { env } from "cloudflare:workers";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { worstCaseCostNusd } from "../src/budget";
import { model } from "../src/model";
import { call, post } from "./call";
import {
  chatRequest,
  freshSession,
  newVisitorIp,
  seedSettings,
} from "./fixtures";

// Every layer of PLAN section 4 trips at its own threshold, and the model is never called
// past a refusal. Thresholds here are fixtures (test/fixtures.ts), not production values.

let modelCall: MockInstance<typeof model.call>;
beforeEach(async () => {
  await seedSettings();
  modelCall = vi.spyOn(model, "call").mockImplementation(async () => ({
    // A new Response per call: workerd forbids sharing one across requests.
    response: Response.json({ answer: "ok" }),
    costNusd: 1_000,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const chat = async (token: string, opts?: Parameters<typeof chatRequest>[1]) =>
  call("/api/chat", chatRequest(token, opts));

describe("message layer (code)", () => {
  it.each([
    ["an empty message", ""],
    ["a blank message", "   "],
    ["a message over 500 characters", "x".repeat(501)],
  ])("refuses %s with 400 and no model call", async (_, message) => {
    const res = await chat(await freshSession(), {
      ip: newVisitorIp(),
      message,
    });
    expect(res.status).toBe(400);
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("accepts exactly 500 characters", async () => {
    const res = await chat(await freshSession(), {
      ip: newVisitorIp(),
      message: "x".repeat(500),
    });
    expect(res.status).toBe(200);
    expect(modelCall).toHaveBeenCalledTimes(1);
  });
});

describe("session layer: messages per hour", () => {
  it("lets the 3rd message through and refuses the 4th with 429", async () => {
    const token = await freshSession();
    const ip = newVisitorIp();
    for (let i = 0; i < 3; i++)
      expect((await chat(token, { ip })).status).toBe(200);
    const res = await chat(token, { ip });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: "rate_limited",
      scope: "session",
    });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(modelCall).toHaveBeenCalledTimes(3);
  });
});

describe("visitor layer", () => {
  it("refuses the 6th message of the day from one visitor across sessions", async () => {
    const ip = newVisitorIp();
    for (let i = 0; i < 5; i++) {
      expect((await chat(await freshSession(), { ip })).status).toBe(200);
    }
    const res = await chat(await freshSession(), { ip });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      error: "rate_limited",
      scope: "visitor",
    });
    expect(modelCall).toHaveBeenCalledTimes(5);
  });

  it("counts an IPv6 /64 as one visitor", async () => {
    for (let i = 1; i <= 5; i++) {
      const ip = `2001:db8:1:2::${i}`;
      expect((await chat(await freshSession(), { ip })).status).toBe(200);
    }
    const res = await chat(await freshSession(), {
      ip: "2001:db8:1:2:ffff::9",
    });
    expect(res.status).toBe(429);
  });

  it("keeps no IP or user agent in D1, only a hash", async () => {
    const ip = "192.0.2.77";
    await chat(await freshSession(), { ip, ua: "Mozilla/5.0 Unique" });
    const { results } = await env.DB.prepare("SELECT key FROM counters").all<{
      key: string;
    }>();
    const keys = results.map((r) => r.key).join("\n");
    expect(keys).not.toContain(ip);
    expect(keys).not.toContain("Mozilla");
  });
});

describe("visitor layer: new sessions per hour", () => {
  const SITEVERIFY_OK = {
    success: true,
    hostname: "maksimtrs.github.io",
    action: "start-chat",
  };
  const startSession = (ip: string) =>
    post(
      "/api/session",
      { turnstileToken: "tt" },
      { "cf-connecting-ip": ip, "user-agent": "ua" },
    );

  it("issues 2 sessions to one visitor and refuses the 3rd with 429", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(SITEVERIFY_OK),
    );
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

describe("global budget", () => {
  const worst = worstCaseCostNusd();
  const usd = (nusd: number) => (nusd / 1e9).toFixed(9);

  it("pauses for the day once the daily budget cannot cover a worst case", async () => {
    await seedSettings({ budget_day_usd: usd(worst - 1) });
    const res = await chat(await freshSession(), { ip: newVisitorIp() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "paused", until: "day" });
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("pauses for the month once the monthly budget cannot cover a worst case", async () => {
    await seedSettings({ budget_month_usd: usd(worst - 1) });
    const res = await chat(await freshSession(), { ip: newVisitorIp() });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "paused", until: "month" });
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("books the actual cost and releases the reserve", async () => {
    await env.DB.prepare("DELETE FROM budget").run();
    await chat(await freshSession(), { ip: newVisitorIp() });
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
    modelCall.mockRejectedValue(new Error("upstream down"));
    const res = await chat(await freshSession(), { ip: newVisitorIp() });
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
    modelCall.mockImplementation(async () => {
      await gate;
      return { response: Response.json({ answer: "ok" }), costNusd: worst };
    });
    const requests = await Promise.all(
      Array.from({ length: 10 }, async () =>
        chatRequest(await freshSession(), { ip: newVisitorIp() }),
      ),
    );
    const pending = requests.map((init) => call("/api/chat", init));
    await vi.waitFor(() => expect(modelCall).toHaveBeenCalledTimes(3));
    release();
    const statuses = (await Promise.all(pending)).map((r) => r.status).sort();
    expect(statuses).toEqual([
      200, 200, 200, 503, 503, 503, 503, 503, 503, 503,
    ]);
    expect(modelCall).toHaveBeenCalledTimes(3);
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
    const res = await chat(await freshSession(), { ip: newVisitorIp() });
    expect(res.status).toBe(503);
    expect(modelCall).not.toHaveBeenCalled();
  });

  it("answers 503 for a malformed threshold", async () => {
    await seedSettings({ budget_day_usd: "lots" });
    expect(
      (await chat(await freshSession(), { ip: newVisitorIp() })).status,
    ).toBe(503);
  });
});
