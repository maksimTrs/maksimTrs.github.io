// Chat backend skeleton (stage 3.1): one health route that proves the Worker is up and D1 is
// migrated. Consent, Turnstile, limits and the model call arrive in later steps.

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function health(env: Env): Promise<Response> {
  try {
    // Touches the table, never returns its rows: settings hold the budget thresholds.
    await env.DB.prepare("SELECT 1 FROM settings LIMIT 1").run();
    return json({ status: "ok" });
  } catch (error) {
    console.error("health: D1 check failed", error);
    return json({ status: "unavailable" }, 503);
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        return json({ error: "method not allowed" }, 405);
      }
      return health(env);
    }
    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
