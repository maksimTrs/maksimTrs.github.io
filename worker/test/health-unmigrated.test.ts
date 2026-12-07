import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { call } from "./call";

// A file of its own: dropping the table must not leak into other tests.
it("GET /api/health → 503 when the settings table is missing", async () => {
  await env.DB.exec("DROP TABLE settings");
  const res = await call("/api/health");
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ status: "unavailable" });
});
