import { describe, expect, it } from "vitest";
import { call, SITE } from "./call";

// Origin is a filter for browsers, not a defence; the session token is the defence.

describe.each(["/api/session", "/api/chat"])("%s origin filter", (path) => {
  const postFrom = (origin?: string) =>
    call(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin ? { origin } : {}),
      },
      body: "{}",
    });

  it("rejects a foreign Origin with 403", async () => {
    const res = await postFrom("https://evil.example");
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rejects a request without Origin with 403", async () => {
    expect((await postFrom()).status).toBe(403);
  });

  it("answers the preflight of the site", async () => {
    const res = await call(path, {
      method: "OPTIONS",
      headers: {
        origin: SITE,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, authorization",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toMatch(
      /authorization/i,
    );
    expect(res.headers.get("vary")).toMatch(/origin/i);
  });

  it("refuses the preflight of a foreign origin with 403", async () => {
    const res = await call(path, {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "POST",
      },
    });
    expect(res.status).toBe(403);
  });

  it("rejects GET with 405", async () => {
    expect((await call(path, { headers: { origin: SITE } })).status).toBe(405);
  });
});

describe("/api/health", () => {
  it("needs no Origin: the deploy smoke check is a plain curl", async () => {
    expect((await call("/api/health")).status).toBe(200);
  });
});
