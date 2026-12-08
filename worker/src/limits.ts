// Rate limits per session and per visitor (PLAN section 4). Thresholds come from the
// `settings` table, never from code: the repo is public. A missing or malformed row closes
// the chat (fail-closed).

import type { SpikeKind } from "./alert-text";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** Length cap of one visitor message, in characters (code layer of PLAN section 4). */
export const MAX_MESSAGE_LENGTH = 500;

export interface Limits {
  /** The kill switch: `chat_enabled = on`. Any other value, or no row, closes the chat. */
  chatEnabled: boolean;
  sessionMessagesPerHour: number;
  visitorMessagesPerDay: number;
  visitorSessionsPerHour: number;
  budgetDayNusd: number;
  budgetMonthNusd: number;
  /** Alert thresholds per hour; a missing one only turns its alert off, not the chat. */
  spikeThresholds: Record<SpikeKind, number | null>;
}

/** Spike kind → the `settings` row with its alert threshold per hour. */
export const SPIKE_SETTINGS: Record<SpikeKind, string> = {
  spike_429: "alert_429_per_hour",
  spike_turnstile_fail: "alert_turnstile_fails_per_hour",
  spike_sessions: "alert_session_refusals_per_hour",
};

export const positiveInt = (value: string | undefined) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const usdToNusd = (value: string | undefined) => {
  if (!value || !/^\d+(\.\d{1,9})?$/.test(value)) return null;
  const n = Math.round(Number(value) * 1e9);
  return n > 0 ? n : null;
};

/** Every row of `settings` as key → value. */
export async function readSettings(
  db: D1Database,
): Promise<Record<string, string | undefined>> {
  const { results } = await db
    .prepare("SELECT key, value FROM settings")
    .all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export async function readLimits(db: D1Database): Promise<Limits | null> {
  const s = await readSettings(db);
  const thresholds = {
    sessionMessagesPerHour: positiveInt(s.session_messages_per_hour),
    visitorMessagesPerDay: positiveInt(s.visitor_messages_per_day),
    visitorSessionsPerHour: positiveInt(s.visitor_sessions_per_hour),
    budgetDayNusd: usdToNusd(s.budget_day_usd),
    budgetMonthNusd: usdToNusd(s.budget_month_usd),
  };
  if (Object.values(thresholds).some((v) => v === null)) {
    console.error("limits: a threshold is missing or malformed in settings");
    return null;
  }
  return {
    chatEnabled: s.chat_enabled !== "off",
    ...(thresholds as Omit<Limits, "chatEnabled" | "spikeThresholds">),
    spikeThresholds: {
      spike_429: positiveInt(s[SPIKE_SETTINGS.spike_429]),
      spike_turnstile_fail: positiveInt(s[SPIKE_SETTINGS.spike_turnstile_fail]),
      spike_sessions: positiveInt(s[SPIKE_SETTINGS.spike_sessions]),
    },
  };
}

export type CounterResult =
  { ok: true; count: number } | { ok: false; retryAfterSeconds: number };

/**
 * Counts one event in a fixed window. Atomic: the increment happens only while the count is
 * under `limit`, in the same statement that checks it, so parallel requests cannot pass.
 */
export async function consume(
  db: D1Database,
  name: string,
  windowMs: number,
  limit: number,
  now: number,
): Promise<CounterResult> {
  const windowEnd = (Math.floor(now / windowMs) + 1) * windowMs;
  const row = await db
    .prepare(
      `INSERT INTO counters (key, count, expires_at) VALUES (?1, 1, ?3)
       ON CONFLICT (key) DO UPDATE SET count = count + 1 WHERE count < ?2
       RETURNING count`,
    )
    .bind(`${name}:${windowEnd}`, limit, windowEnd)
    .first<{ count: number }>();
  return row
    ? { ok: true, count: row.count }
    : { ok: false, retryAfterSeconds: Math.ceil((windowEnd - now) / 1000) };
}

export const windows = { hour: HOUR_MS, day: DAY_MS } as const;

/** IPv4 as is; IPv6 cut to its /64 prefix (one household or one cloud host). */
export function ipPrefix(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::")
    ? [
        ...left,
        ...Array<string>(8 - left.length - right.length).fill("0"),
        ...right,
      ]
    : left;
  return groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":");
}

/** The visitor's key: HMAC of the IP prefix. D1 never sees the address. */
export async function visitorKey(
  salt: string,
  request: Request,
): Promise<string> {
  // The address alone: a client picks its user agent, so it would make a new visitor at will.
  const ip = ipPrefix(request.headers.get("cf-connecting-ip") ?? "unknown");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(salt),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(ip),
  );
  return new Uint8Array(mac).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  });
}

/** The daily cleanup: counters whose window has ended (they hold hashed visitor keys). */
export async function deleteExpiredCounters(
  db: D1Database,
  now: number,
): Promise<number> {
  const result = await db
    .prepare("DELETE FROM counters WHERE expires_at <= ?")
    .bind(now)
    .run();
  return result.meta.changes;
}
