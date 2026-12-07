import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { signSession } from "../src/session";
import { visitorOf } from "./fixtures";
import { post, SITE } from "./call";
import { seedSettings } from "./fixtures";
import { stubUpstream } from "./upstream";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const passed = {
  success: true,
  hostname: "maksimtrs.github.io",
  action: "start-chat",
  "error-codes": [],
};

let fetchSpy: ReturnType<typeof vi.spyOn<typeof globalThis, "fetch">>;
/** Stubs the outbound siteverify call; any other outbound call fails the test. */
const siteverify = (result: object) =>
  fetchSpy.mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== SITEVERIFY)
      throw new Error(`unexpected outbound fetch: ${url}`);
    return Response.json(result);
  });

beforeEach(async () => {
  await seedSettings();
  fetchSpy = vi.spyOn(globalThis, "fetch");
});
afterEach(() => {
  fetchSpy.mockRestore();
});

const startSession = () => post("/api/session", { turnstileToken: "tt" });

describe("POST /api/session", () => {
  it("issues a signed session token after a passed challenge", async () => {
    siteverify(passed);
    const res = await startSession();
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    const body = await res.json<{ token: string; expiresAt: string }>();
    expect(body.token).toMatch(/^[\w-]+\.[\w-]+$/);
    const ttl = Date.parse(body.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(59 * 60_000);
    expect(ttl).toBeLessThanOrEqual(60 * 60_000);
    // The secret goes to siteverify, never anywhere else.
    const sent = fetchSpy.mock.calls[0]?.[1]?.body;
    expect(JSON.parse(String(sent))).toMatchObject({
      secret: "test-turnstile-secret",
      response: "tt",
    });
  });

  it.each([
    [
      "a failed challenge",
      { success: false, "error-codes": ["invalid-input-response"] },
    ],
    ["a token from another site", { ...passed, hostname: "evil.example" }],
    ["a token for another action", { ...passed, action: "login" }],
  ])("rejects %s with 401", async (_, result) => {
    siteverify(result);
    expect((await startSession()).status).toBe(401);
  });

  it.each([
    ["no token", {}],
    ["an empty token", { turnstileToken: "" }],
    ["an oversized token", { turnstileToken: "x".repeat(2049) }],
  ])("rejects %s with 401 without calling siteverify", async (_, body) => {
    siteverify(passed);
    expect((await post("/api/session", body)).status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("answers 502 when siteverify is down, and issues nothing", async () => {
    fetchSpy.mockResolvedValue(new Response("oops", { status: 500 }));
    const res = await startSession();
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("token");
  });
});

describe("POST /api/chat sessions", () => {
  const chat = (token?: string) =>
    post(
      "/api/chat",
      { message: "hi" },
      token ? { authorization: `Bearer ${token}` } : {},
    );

  it("rejects a request without a session with 401", async () => {
    expect((await chat()).status).toBe(401);
  });

  it("rejects a forged session with 401", async () => {
    const real = await signSession(
      env.SESSION_HMAC_KEY,
      Date.now(),
      await visitorOf("unknown"),
    );
    const [payload] = real.token.split(".");
    expect((await chat(`${payload}.AAAA`)).status).toBe(401);
    expect((await chat(`${payload}x.${real.token.split(".")[1]}`)).status).toBe(
      401,
    );
    expect((await chat("garbage")).status).toBe(401);
  });

  it("rejects a session signed with another key with 401", async () => {
    const other = await signSession(
      "another-key",
      Date.now(),
      await visitorOf("unknown"),
    );
    expect((await chat(other.token)).status).toBe(401);
  });

  it("rejects an expired session with 401", async () => {
    const old = await signSession(
      env.SESSION_HMAC_KEY,
      Date.now() - 61 * 60_000,
      await visitorOf("unknown"),
    );
    expect((await chat(old.token)).status).toBe(401);
  });

  it("accepts a fresh session", async () => {
    siteverify(passed);
    const { token } = await (await startSession()).json<{ token: string }>();
    fetchSpy.mockRestore();
    stubUpstream();
    const res = await chat(token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await res.text();
  });
});

describe("fail-closed secrets", () => {
  const request = (path: string) =>
    new Request<unknown, IncomingRequestCfProperties>(
      `https://worker.test${path}`,
      {
        method: "POST",
        headers: { origin: SITE, "content-type": "application/json" },
        body: JSON.stringify({ turnstileToken: "tt" }),
      },
    );

  it.each([
    "TURNSTILE_SECRET",
    "SESSION_HMAC_KEY",
    "IP_HASH_SALT",
    "ANTHROPIC_API_KEY",
    "CF_AIG_TOKEN",
    "CF_ACCOUNT_ID",
    "AI_GATEWAY_ID",
  ])(
    "answers 503 when %s is not set, without any outbound call",
    async (secret) => {
      siteverify(passed);
      for (const path of ["/api/session", "/api/chat"]) {
        const res = await worker.fetch(
          request(path),
          { ...env, [secret]: "" },
          createExecutionContext(),
        );
        expect(res.status, path).toBe(503);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );
});
