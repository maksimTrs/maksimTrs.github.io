import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call } from "./call";

// D1 storage is isolated per test file, not per test: tests here leave the table as found.

describe("GET /api/health", () => {
  it("answers ok once the database is migrated", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("never echoes settings", async () => {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?)")
      .bind("chat_enabled", "on")
      .run();
    try {
      const body = await (await call("/api/health")).text();
      expect(body).toBe(JSON.stringify({ status: "ok" }));
    } finally {
      await env.DB.prepare("DELETE FROM settings").run();
    }
  });

  it("rejects other methods with 405", async () => {
    expect((await call("/api/health", { method: "POST" })).status).toBe(405);
  });
});

describe("routing", () => {
  it("returns 404 for an unknown path", async () => {
    expect((await call("/nope")).status).toBe(404);
  });
});

describe("migrations", () => {
  it("create an empty settings table: no thresholds ship in the repo", async () => {
    const { results } = await env.DB.prepare("SELECT key FROM settings").all();
    expect(results).toEqual([]);
  });
});
