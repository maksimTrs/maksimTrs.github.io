// Chat backend. Order of checks for /api/session and /api/chat: Origin → secrets present →
// method → session or Turnstile. The model call (stage 3.4) sits behind all of them.

import { signSession, verifySession } from "./session";
import { MAX_TOKEN_LENGTH, verifyTurnstile } from "./turnstile";

const API_ROUTES = new Set(["/api/session", "/api/chat"]);

const json = (
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response =>
  Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });

const allowedOrigins = (env: Env) =>
  new Set(
    env.ALLOWED_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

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

async function startSession(
  request: Request,
  env: Env,
  secrets: { turnstile: string; hmac: string },
  cors: HeadersInit,
): Promise<Response> {
  const body = await request
    .json<{ turnstileToken?: unknown }>()
    .catch(() => null);
  const token = body?.turnstileToken;
  if (
    typeof token !== "string" ||
    token === "" ||
    token.length > MAX_TOKEN_LENGTH
  ) {
    return json({ error: "challenge required" }, 401, cors);
  }
  const hostnames = new Set(
    [...allowedOrigins(env)].map((origin) => new URL(origin).hostname),
  );
  const verdict = await verifyTurnstile(
    secrets.turnstile,
    token,
    hostnames,
    request.headers.get("cf-connecting-ip"),
  );
  if (verdict === "unavailable")
    return json({ error: "challenge check unavailable" }, 502, cors);
  if (verdict === "failed")
    return json({ error: "challenge failed" }, 401, cors);
  const { token: sessionToken, session } = await signSession(
    secrets.hmac,
    Date.now(),
  );
  return json(
    { token: sessionToken, expiresAt: new Date(session.exp).toISOString() },
    200,
    cors,
  );
}

async function chat(
  request: Request,
  hmac: string,
  cors: HeadersInit,
): Promise<Response> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
  const session = token ? await verifySession(hmac, token, Date.now()) : null;
  if (!session) return json({ error: "session required" }, 401, cors);
  return json({ error: "not implemented" }, 501, cors);
}

async function api(
  request: Request,
  env: Env,
  pathname: string,
): Promise<Response> {
  // A filter for browsers, not a defence: anything outside the site is refused up front.
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(env).has(origin)) {
    return json({ error: "origin not allowed" }, 403);
  }
  const cors = { "access-control-allow-origin": origin, vary: "Origin" };
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type, authorization",
        "access-control-max-age": "600",
      },
    });
  }
  const { TURNSTILE_SECRET: turnstile, SESSION_HMAC_KEY: hmac } = env;
  if (!turnstile || !hmac) {
    console.error("api: a secret is missing, refusing every request");
    return json({ error: "unavailable" }, 503, cors);
  }
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405, {
      ...cors,
      allow: "POST, OPTIONS",
    });
  }
  return pathname === "/api/session"
    ? startSession(request, env, { turnstile, hmac }, cors)
    : chat(request, hmac, cors);
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (API_ROUTES.has(pathname)) return api(request, env, pathname);
    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        return json({ error: "method not allowed" }, 405);
      }
      return health(env);
    }
    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
