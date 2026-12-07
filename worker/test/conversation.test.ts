import { env } from "cloudflare:workers";
import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { verifySession } from "../src/session";
import { call, post, SITE } from "./call";
import { DEFAULT_IP, freshSession, visitorOf } from "./fixtures";
import { stubUpstream } from "./upstream";

// The visitor's control over stored text (PLAN section 6): "Delete conversation" removes every
// record of the session, and nothing is kept longer than 30 days.

const DAY_MS = 24 * 60 * 60_000;

const sidOf = async (token: string) => {
  const session = await verifySession(
    env.SESSION_HMAC_KEY,
    token,
    Date.now(),
    await visitorOf(DEFAULT_IP),
  );
  if (!session) throw new Error("fixture token does not verify");
  return session.sid;
};

const store = (sid: string, text: string, createdAt = Date.now()) =>
  env.DB.prepare(
    "INSERT INTO messages (sid, role, text, created_at) VALUES (?, 'user', ?, ?)",
  )
    .bind(sid, text, createdAt)
    .run();

const texts = async () =>
  (
    await env.DB.prepare("SELECT text FROM messages ORDER BY id").all<{
      text: string;
    }>()
  ).results.map((row) => row.text);

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM messages").run();
});

describe("POST /api/conversation/delete", () => {
  const remove = (token?: string) =>
    post(
      "/api/conversation/delete",
      {},
      {
        "cf-connecting-ip": DEFAULT_IP,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    );

  it("deletes every record of the session and nothing of others", async () => {
    const mine = await freshSession();
    const theirs = await freshSession();
    await store(await sidOf(mine), "my question");
    await store(await sidOf(mine), "my answer");
    await store(await sidOf(theirs), "their question");

    const res = await remove(mine);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 2 });
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(await texts()).toEqual(["their question"]);
  });

  it("answers 401 without a valid session and deletes nothing", async () => {
    await store(await sidOf(await freshSession()), "kept");
    for (const token of [undefined, "forged.token"]) {
      const res = await remove(token);
      expect(res.status).toBe(401);
    }
    expect(await texts()).toEqual(["kept"]);
  });

  it("is refused from another origin", async () => {
    const res = await call("/api/conversation/delete", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        authorization: `Bearer ${await freshSession()}`,
      },
    });
    expect(res.status).toBe(403);
  });
});

describe("the daily cleanup (cron at 05:00 UTC)", () => {
  // The cleanup runs after the daily digest, which goes to Telegram (stubbed).
  beforeEach(() => {
    stubUpstream();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  /** 05:00 UTC today: the hour of the digest and the cleanup. */
  const fiveUtc = () => {
    const d = new Date();
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5);
  };

  it("deletes records older than 30 days and keeps younger ones", async () => {
    const now = fiveUtc();
    const sid = await sidOf(await freshSession());
    await store(sid, "31 days old", now - 31 * DAY_MS);
    await store(sid, "29 days old", now - 29 * DAY_MS);
    await store(sid, "today", now);

    const ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({ scheduledTime: now, cron: "0 * * * *" }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);

    expect(await texts()).toEqual(["29 days old", "today"]);
  });

  it("deletes rate-limit counters whose window has ended", async () => {
    const now = fiveUtc();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM counters"),
      env.DB.prepare(
        "INSERT INTO counters (key, count, expires_at) VALUES ('ended', 1, ?), ('open', 1, ?)",
      ).bind(now - 1, now + 60_000),
    ]);

    const ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({ scheduledTime: now }),
      env,
      ctx,
    );
    await waitOnExecutionContext(ctx);

    const { results } = await env.DB.prepare("SELECT key FROM counters").all();
    expect(results).toEqual([{ key: "open" }]);
  });
});

describe("CORS", () => {
  it("lets the page read retry-after, for the rate-limit timer", async () => {
    const res = await post("/api/chat", {});
    expect(res.headers.get("access-control-expose-headers")).toBe(
      "retry-after",
    );
  });
});
