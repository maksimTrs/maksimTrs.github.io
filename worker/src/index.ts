// Chat backend. Order of checks for /api/session and /api/chat: Origin → secrets present →
// method → session or Turnstile → thresholds in settings → rate limits → budget reserve.
// The model is called only past all of them (PLAN section 4).

import { reserve, settle } from "./budget";
import {
  consume,
  MAX_MESSAGE_LENGTH,
  readLimits,
  visitorKey,
  windows,
  type CounterResult,
} from "./limits";
import { model } from "./model";
import { signSession, verifySession } from "./session";
import { MAX_TOKEN_LENGTH, verifyTurnstile } from "./turnstile";

interface Secrets {
  turnstile: string;
  hmac: string;
  ipSalt: string;
}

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
  secrets: Secrets,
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
  const limits = await readLimits(env.DB);
  if (!limits) return json({ error: "unavailable" }, 503, cors);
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
  const now = Date.now();
  const visitor = await visitorKey(secrets.ipSalt, request);
  const sessions = await consume(
    env.DB,
    `visitor-sessions:${visitor}`,
    windows.hour,
    limits.visitorSessionsPerHour,
    now,
  );
  if (!sessions.ok) return rateLimited("visitor", sessions, cors);
  const { token: sessionToken, session } = await signSession(secrets.hmac, now);
  return json(
    { token: sessionToken, expiresAt: new Date(session.exp).toISOString() },
    200,
    cors,
  );
}

const rateLimited = (
  scope: "session" | "visitor",
  result: Extract<CounterResult, { ok: false }>,
  cors: HeadersInit,
) =>
  json({ error: "rate_limited", scope }, 429, {
    ...cors,
    "retry-after": String(result.retryAfterSeconds),
  });

async function chat(
  request: Request,
  env: Env,
  secrets: Secrets,
  cors: HeadersInit,
): Promise<Response> {
  const now = Date.now();
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
  const session = token ? await verifySession(secrets.hmac, token, now) : null;
  if (!session) return json({ error: "session required" }, 401, cors);

  const body = await request.json<{ message?: unknown }>().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message === "" || message.length > MAX_MESSAGE_LENGTH) {
    return json({ error: "message must be 1–500 characters" }, 400, cors);
  }

  const limits = await readLimits(env.DB);
  if (!limits) return json({ error: "unavailable" }, 503, cors);

  const perSession = await consume(
    env.DB,
    `session:${session.sid}`,
    windows.hour,
    limits.sessionMessagesPerHour,
    now,
  );
  if (!perSession.ok) return rateLimited("session", perSession, cors);
  const visitor = await visitorKey(secrets.ipSalt, request);
  const perVisitor = await consume(
    env.DB,
    `visitor-messages:${visitor}`,
    windows.day,
    limits.visitorMessagesPerDay,
    now,
  );
  if (!perVisitor.ok) return rateLimited("visitor", perVisitor, cors);

  const reservation = await reserve(env.DB, now, {
    dayNusd: limits.budgetDayNusd,
    monthNusd: limits.budgetMonthNusd,
  });
  if (!reservation.ok) {
    return json({ error: "paused", until: reservation.until }, 503, cors);
  }
  let cost = 0;
  try {
    const result = await model.call({ message });
    cost = result.costNusd;
    const headers = new Headers(result.response.headers);
    for (const [name, value] of Object.entries(cors)) headers.set(name, value);
    return new Response(result.response.body, {
      status: result.response.status,
      headers,
    });
  } catch (error) {
    console.error("chat: model call failed", error);
    return json({ error: "upstream error" }, 502, cors);
  } finally {
    await settle(env.DB, reservation, cost);
  }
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
  const {
    TURNSTILE_SECRET: turnstile,
    SESSION_HMAC_KEY: hmac,
    IP_HASH_SALT: ipSalt,
  } = env;
  if (!turnstile || !hmac || !ipSalt) {
    console.error("api: a secret is missing, refusing every request");
    return json({ error: "unavailable" }, 503, cors);
  }
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405, {
      ...cors,
      allow: "POST, OPTIONS",
    });
  }
  const secrets = { turnstile, hmac, ipSalt };
  return pathname === "/api/session"
    ? startSession(request, env, secrets, cors)
    : chat(request, env, secrets, cors);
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
