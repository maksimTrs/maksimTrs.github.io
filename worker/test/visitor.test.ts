import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, post } from "./call";
import { chatRequest, newVisitorIp, seedSettings } from "./fixtures";
import { stubUpstream } from "./upstream";

// Who a visitor is, as the limits and the session see it: the network address alone. A client
// picks its own user agent, so one in the key would let a script be a new visitor each time;
// a session token works only from the address it was issued to.

beforeEach(async () => {
  await seedSettings();
  await env.DB.prepare("DELETE FROM counters").run();
  stubUpstream();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const startSession = (ip: string, ua = "browser") =>
  post(
    "/api/session",
    { turnstileToken: "tt" },
    { "cf-connecting-ip": ip, "user-agent": ua },
  );

const tokenFor = async (ip: string) =>
  (await (await startSession(ip)).json<{ token: string }>()).token;

const ask = async (token: string, ip: string, ua = "browser") => {
  const res = await call("/api/chat", chatRequest(token, { ip, ua }));
  await res.clone().text();
  return res;
};

describe("a changed user agent is the same visitor", () => {
  it("for new sessions per hour", async () => {
    const ip = newVisitorIp();
    expect((await startSession(ip, "agent-1")).status).toBe(200);
    expect((await startSession(ip, "agent-2")).status).toBe(200);
    const res = await startSession(ip, "agent-3");
    expect(res.status).toBe(429);
  });

  it("for messages per day", async () => {
    const ip = newVisitorIp();
    // 5 a day (fixture) over 2 sessions; the 6th goes to the one with 2 used, so the session
    // limit (3 an hour) is not what refuses it.
    const sessions = [await tokenFor(ip), await tokenFor(ip)];
    for (let i = 0; i < 5; i++) {
      const res = await ask(sessions[i % 2] ?? "", ip, `agent-${String(i)}`);
      expect(res.status).toBe(200);
    }
    const res = await ask(sessions[1] ?? "", ip, "agent-new");
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ scope: "visitor" });
  });
});

describe("a session token is bound to its visitor", () => {
  it("works from the address it was issued to, under any user agent", async () => {
    const ip = newVisitorIp();
    const token = await tokenFor(ip);
    expect((await ask(token, ip, "another-agent")).status).toBe(200);
  });

  it("is refused from another address: chat and delete", async () => {
    const token = await tokenFor(newVisitorIp());
    const elsewhere = newVisitorIp();
    expect((await ask(token, elsewhere)).status).toBe(401);
    const res = await call("/api/conversation/delete", {
      method: "POST",
      headers: {
        origin: "https://maksimtrs.github.io",
        authorization: `Bearer ${token}`,
        "cf-connecting-ip": elsewhere,
      },
    });
    expect(res.status).toBe(401);
  });

  it("keeps an IPv6 visitor across addresses of the same /64", async () => {
    const token = await tokenFor("2001:db8:7:7::1");
    expect((await ask(token, "2001:db8:7:7:abcd::2")).status).toBe(200);
  });
});
