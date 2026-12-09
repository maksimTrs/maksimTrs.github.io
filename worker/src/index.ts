// Chat backend. Order of checks for the API routes: Origin → secrets present → method →
// kill switch and thresholds in settings → session or Turnstile → rate limits → budget reserve.
// The model is called only past all of them (PLAN section 4), and its answer is streamed back
// as server-sent events: `text` chunks, then `done` (or `error` if the stream breaks, or
// `withheld` if the answer starts to print the prompt — src/leak.ts).

import Anthropic from "@anthropic-ai/sdk";
import type { Stream } from "@anthropic-ai/sdk/streaming";
import {
  budgetExhausted,
  checkBudget,
  noteSpike as countSpike,
  promptLeak,
  telegramOf,
  upstreamError,
  type SpikeKind,
  type Telegram,
} from "./alerts";
import { costOf, reserve, settle, type Reservation } from "./budget";
import { hourly } from "./cron";
import { logChat, type ChatEvent, type ChatOutcome } from "./events";
import { deleteConversation, loadHistory, saveTurn } from "./history";
import { leakDetector } from "./leak";
import {
  consume,
  MAX_MESSAGE_LENGTH,
  readLimits,
  visitorKey,
  windows,
  type CounterResult,
  type Limits,
} from "./limits";
import { emptyTally, openChat, tally, type Upstream } from "./model";
import { CHAT_MODEL } from "./models";
import { CANARY, RULES } from "./rules";
import { signSession, verifySession } from "./session";
import { exportChat, langfuseOf, type Langfuse } from "./trace";
import { MAX_TOKEN_LENGTH, verifyTurnstile } from "./turnstile";

/** Checked on the answer so far before each chunk goes out: the visitor never gets a whole
 *  quoted rule, at most the words before the one that completes it. */
const findLeak = leakDetector(RULES, CANARY);

interface Secrets {
  turnstile: string;
  hmac: string;
  ipSalt: string;
  upstream: Upstream;
  telegram: Telegram | null;
  langfuse: Langfuse | null;
}

/** Counts a refusal, and alerts on the one that crosses its threshold, without holding up
 *  the answer. */
const noteSpike = (
  env: Env,
  ctx: ExecutionContext,
  secrets: Secrets,
  limits: Limits,
  ...kinds: SpikeKind[]
) => {
  const now = Date.now();
  ctx.waitUntil(
    Promise.all(
      kinds.map((kind) =>
        countSpike(
          env.DB,
          secrets.telegram,
          kind,
          limits.spikeThresholds[kind],
          now,
        ),
      ),
    ).catch((error: unknown) => {
      console.error("alerts: spike not counted or its alert failed", error);
    }),
  );
};

const API_ROUTES = new Set([
  "/api/session",
  "/api/chat",
  "/api/conversation/delete",
]);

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
  ctx: ExecutionContext,
  secrets: Secrets,
  limits: Limits,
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
  if (verdict === "failed") {
    noteSpike(env, ctx, secrets, limits, "spike_turnstile_fail");
    return json({ error: "challenge failed" }, 401, cors);
  }
  const now = Date.now();
  const visitor = await visitorKey(secrets.ipSalt, request);
  const sessions = await consume(
    env.DB,
    `visitor-sessions:${visitor}`,
    windows.hour,
    limits.visitorSessionsPerHour,
    now,
  );
  if (!sessions.ok) {
    noteSpike(env, ctx, secrets, limits, "spike_sessions", "spike_429");
    return rateLimited("visitor", sessions, cors);
  }
  const { token: sessionToken, session } = await signSession(
    secrets.hmac,
    now,
    visitor,
  );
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

/** The session in `Authorization: Bearer <token>`, or null if absent, forged, expired or
 *  sent from another address than the one it was issued to. */
async function sessionOf(request: Request, secrets: Secrets, now: number) {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
  if (!token) return null;
  const visitor = await visitorKey(secrets.ipSalt, request);
  return verifySession(secrets.hmac, token, now, visitor);
}

/** "Delete conversation": removes every stored record of the session (PLAN section 6). */
async function deleteChat(
  request: Request,
  env: Env,
  secrets: Secrets,
  cors: HeadersInit,
): Promise<Response> {
  const session = await sessionOf(request, secrets, Date.now());
  if (!session) return json({ error: "session required" }, 401, cors);
  const deleted = await deleteConversation(env.DB, session.sid);
  return json({ deleted }, 200, cors);
}

async function chat(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  secrets: Secrets,
  limits: Limits,
  cors: HeadersInit,
): Promise<Response> {
  const now = Date.now();
  const session = await sessionOf(request, secrets, now);
  if (!session) return json({ error: "session required" }, 401, cors);

  const body = await request.json<{ message?: unknown }>().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (message === "" || message.length > MAX_MESSAGE_LENGTH) {
    return json({ error: "message must be 1–500 characters" }, 400, cors);
  }

  const perSession = await consume(
    env.DB,
    `session:${session.sid}`,
    windows.hour,
    limits.sessionMessagesPerHour,
    now,
  );
  if (!perSession.ok) {
    noteSpike(env, ctx, secrets, limits, "spike_429");
    return rateLimited("session", perSession, cors);
  }
  const visitor = await visitorKey(secrets.ipSalt, request);
  const perVisitor = await consume(
    env.DB,
    `visitor-messages:${visitor}`,
    windows.day,
    limits.visitorMessagesPerDay,
    now,
  );
  if (!perVisitor.ok) {
    noteSpike(env, ctx, secrets, limits, "spike_429");
    return rateLimited("visitor", perVisitor, cors);
  }

  const caps = {
    dayNusd: limits.budgetDayNusd,
    monthNusd: limits.budgetMonthNusd,
  };
  const reservation = await reserve(env.DB, now, caps);
  if (!reservation.ok) {
    ctx.waitUntil(
      budgetExhausted(env.DB, secrets.telegram, now, reservation.until),
    );
    return json({ error: "paused", until: reservation.until }, 503, cors);
  }
  const started = Date.now();
  const history = await loadHistory(env.DB, session.sid);
  const opened = await openChat(secrets.upstream, history, message);
  if (!opened.ok) {
    // Not billed → hand the reserve back; maybe billed → keep it booked as spent.
    const cost = opened.billed ? reservation.amount : 0;
    await settle(env.DB, reservation, cost);
    const paused = opened.reason === "paused";
    console.error(
      paused ? "chat: paused by a spend cap" : "chat: model call failed",
      opened.detail,
    );
    const event = {
      event: "chat",
      model: CHAT_MODEL,
      outcome: paused ? "paused" : "upstream_error",
      stopReason: null,
      usage: null,
      costNusd: cost,
      latencyMs: Date.now() - started,
    } as const;
    logChat(event);
    ctx.waitUntil(exportChat(secrets.langfuse, event, Date.now()));
    ctx.waitUntil(
      upstreamError(env.DB, secrets.telegram, now, {
        status: opened.status,
        source: opened.source,
        message: opened.message,
        paused,
      }),
    );
    return paused
      ? json({ error: "paused", until: "month" }, 503, cors)
      : json({ error: "upstream error" }, 502, cors);
  }
  const { readable, writable } = new TransformStream<Uint8Array>();
  // The relay outlives the response: it books the cost even if the visitor leaves mid-answer.
  ctx.waitUntil(
    relay(opened.events, writable.getWriter(), {
      db: env.DB,
      reservation,
      sid: session.sid,
      question: message,
      started,
      telegram: secrets.telegram,
      langfuse: secrets.langfuse,
      caps,
    }),
  );
  return new Response(readable, {
    headers: {
      ...cors,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Copies the answer to the browser, then books its cost and saves the turn. */
async function relay(
  events: Stream<Anthropic.RawMessageStreamEvent>,
  writer: WritableStreamDefaultWriter<Uint8Array>,
  turn: {
    db: D1Database;
    reservation: Extract<Reservation, { ok: true }>;
    sid: string;
    question: string;
    started: number;
    telegram: Telegram | null;
    langfuse: Langfuse | null;
    caps: { dayNusd: number; monthNusd: number };
  },
): Promise<void> {
  const encoder = new TextEncoder();
  const send = (event: string, data: object) =>
    writer.write(
      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    );
  const counts = emptyTally();
  let answer = "";
  let stopReason: string | null = null;
  let outcome: ChatOutcome = "ok";
  try {
    for await (const event of events) {
      tally(counts, event);
      if (event.type === "message_delta") stopReason = event.delta.stop_reason;
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta"
      ) {
        if (findLeak(answer + event.delta.text)) {
          // Stop generating (nothing more is billed); the browser drops what it showed.
          outcome = "withheld";
          events.controller.abort();
          await send("withheld", {});
          break;
        }
        answer += event.delta.text;
        await send("text", { text: event.delta.text });
      }
    }
  } catch (error) {
    // Upstream broke or the visitor left: stop generating, so nothing more is billed.
    console.error("chat: stream interrupted", error);
    outcome = "stream_error";
    events.controller.abort();
  }
  // Without the final usage the output is unknown: keep the whole reserve as spent.
  const cost = counts.final ? costOf(counts.usage) : turn.reservation.amount;
  await settle(turn.db, turn.reservation, cost);
  if (outcome === "ok" && answer) {
    await saveTurn(turn.db, turn.sid, turn.question, answer, Date.now());
  }
  // After the turn is saved, so the alert counts this question too.
  try {
    await checkBudget(turn.db, turn.telegram, Date.now(), turn.caps);
  } catch (error) {
    console.error("alerts: budget check failed", error);
  }
  if (outcome === "withheld") {
    console.error("chat: answer withheld, it started to print the prompt");
    try {
      await promptLeak(turn.db, turn.telegram, Date.now());
    } catch (error) {
      console.error("alerts: prompt leak alert failed", error);
    }
  }
  const event: ChatEvent = {
    event: "chat",
    model: CHAT_MODEL,
    outcome,
    stopReason,
    usage: counts.final ? counts.usage : null,
    costNusd: cost,
    latencyMs: Date.now() - turn.started,
  };
  logChat(event);
  try {
    // `withheld` already went out in its place.
    if (outcome !== "withheld") {
      await send(outcome === "ok" ? "done" : "error", { stopReason });
    }
    await writer.close();
  } catch {
    // The visitor is gone; the turn is booked either way.
  }
  // Last, after the answer is closed: the visitor never waits for the trace.
  await exportChat(turn.langfuse, event, Date.now());
}

async function api(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  pathname: string,
): Promise<Response> {
  // A filter for browsers, not a defence: anything outside the site is refused up front.
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(env).has(origin)) {
    return json({ error: "origin not allowed" }, 403);
  }
  const cors = {
    "access-control-allow-origin": origin,
    // The rate-limit answer carries the wait; the page shows it as a timer.
    "access-control-expose-headers": "retry-after",
    vary: "Origin",
  };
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
    ANTHROPIC_API_KEY: apiKey,
    CF_AIG_TOKEN: gatewayToken,
    CF_ACCOUNT_ID: accountId,
    AI_GATEWAY_ID: gatewayId,
  } = env;
  if (
    !turnstile ||
    !hmac ||
    !ipSalt ||
    !apiKey ||
    !gatewayToken ||
    !accountId ||
    !gatewayId
  ) {
    console.error(
      "api: a secret or setting is missing, refusing every request",
    );
    return json({ error: "unavailable" }, 503, cors);
  }
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405, {
      ...cors,
      allow: "POST, OPTIONS",
    });
  }
  const secrets = {
    turnstile,
    hmac,
    ipSalt,
    upstream: { accountId, gatewayId, apiKey, gatewayToken },
    telegram: telegramOf(env),
    langfuse: langfuseOf(env),
  };
  // Deleting stays possible while the chat is off: it is the visitor's right (PLAN section 6).
  if (pathname === "/api/conversation/delete") {
    return deleteChat(request, env, secrets, cors);
  }
  // Kill switch first: no Turnstile, no counter, no model call while the chat is off.
  const limits = await readLimits(env.DB);
  if (!limits?.chatEnabled) return json({ error: "unavailable" }, 503, cors);
  if (pathname === "/api/session") {
    return startSession(request, env, ctx, secrets, limits, cors);
  }
  return chat(request, env, ctx, secrets, limits, cors);
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (API_ROUTES.has(pathname)) return api(request, env, ctx, pathname);
    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        return json({ error: "method not allowed" }, 405);
      }
      return health(env);
    }
    return json({ error: "not found" }, 404);
  },

  // Hourly cron (wrangler.jsonc `triggers`): spike alerts; at 05:00 UTC the digest and the
  // cleanup (src/cron.ts).
  async scheduled(controller, env, ctx): Promise<void> {
    ctx.waitUntil(hourly(env, controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
