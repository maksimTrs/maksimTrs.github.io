// Owner alerts in Telegram (docs: PLAN section 4). The limits stop spending on their own;
// alerts are how the owner notices an attack within minutes and pulls the kill switch.
// A message holds numbers only — never visitor text, hashes or tokens — so Telegram does not
// become one more place that keeps personal data (PLAN section 6).

import { periodsAt } from "./budget";
import { consume, windows } from "./limits";

export type SpikeKind = "spike_429" | "spike_turnstile_fail" | "spike_sessions";

export type AlertKind =
  | "budget_day_50"
  | "budget_day_100"
  | "budget_month_50"
  | "budget_month_80"
  | "budget_month_100"
  | "upstream_error"
  | "daily_digest"
  | SpikeKind;

export interface Telegram {
  token: string;
  chatId: string;
}

export const telegramOf = (env: Env): Telegram | null =>
  env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
    ? { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID }
    : null;

const iso = (now: number) => new Date(now).toISOString();
export const dayOf = (now: number) => iso(now).slice(0, 10);
export const monthOf = (now: number) => iso(now).slice(0, 7);
export const hourOf = (now: number) => iso(now).slice(0, 13);

export const usd = (nusd: number) => `$${(nusd / 1e9).toFixed(3)}`;

const KILL_SWITCH =
  "Kill switch: npx wrangler d1 execute ai-factory-chat --remote --command " +
  `"UPDATE settings SET value='off' WHERE key='chat_enabled'"`;

/** A Telegram send that hangs must not hold the Worker: the alert is dropped instead. */
const SEND_TIMEOUT_MS = 5_000;

/**
 * Sends `lines` once per kind and period. The row goes in first, so parallel requests that
 * cross the same threshold make one message; a failed send is logged and not retried
 * (retries during an attack would hit Telegram's rate limit and drown the next alert).
 */
export async function alert(
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  kind: AlertKind,
  period: string,
  lines: string[],
): Promise<void> {
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO alerts (kind, period, sent_at) VALUES (?, ?, ?)",
    )
    .bind(kind, period, iso(now))
    .run();
  if (inserted.meta.changes !== 1) return;
  if (!telegram) {
    console.error(`alerts: Telegram is not configured, ${kind} not sent`);
    return;
  }
  const icon = kind === "daily_digest" ? "📊" : "⚠️";
  const text = [
    `${icon} ${kind} — ${iso(now).slice(0, 16).replace("T", " ")} UTC`,
    ...lines,
  ].join("\n");
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${telegram.token}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: telegram.chatId,
          text,
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      console.error(
        `alerts: Telegram answered ${String(res.status)}, ${kind} lost`,
      );
    }
  } catch (error) {
    // The error may carry the URL, and the URL carries the bot token: log its name only.
    console.error(
      `alerts: Telegram unreachable (${error instanceof Error ? error.name : "unknown"}), ${kind} lost`,
    );
  }
}

interface Caps {
  dayNusd: number;
  monthNusd: number;
}

/** After a call is booked: the day at 50 %, the month at 50 % and 80 % of its cap. */
export async function checkBudget(
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  caps: Caps,
): Promise<void> {
  const periods = periodsAt(now);
  const { results } = await db
    .prepare(
      "SELECT period, spent_nusd + reserved_nusd AS used FROM budget WHERE period IN (?, ?)",
    )
    .bind(periods.day, periods.month)
    .all<{ period: string; used: number }>();
  const used = (period: string) =>
    results.find((r) => r.period === period)?.used ?? 0;
  const day = used(periods.day);
  const month = used(periods.month);
  if (day * 2 >= caps.dayNusd) {
    await alert(db, telegram, now, "budget_day_50", dayOf(now), [
      `Daily spend ${usd(day)} of ${usd(caps.dayNusd)} (${percent(day, caps.dayNusd)}).`,
      KILL_SWITCH,
    ]);
  }
  for (const level of [50, 80] as const) {
    if (month * 100 >= caps.monthNusd * level) {
      await alert(db, telegram, now, `budget_month_${level}`, monthOf(now), [
        `Monthly spend ${usd(month)} of ${usd(caps.monthNusd)} (${percent(month, caps.monthNusd)}).`,
        KILL_SWITCH,
      ]);
    }
  }
}

const percent = (part: number, whole: number) =>
  `${String(Math.floor((part * 100) / whole))}%`;

/** A question refused by the D1 cap: the chat is paused until tomorrow or next month. */
export const budgetExhausted = (
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  until: "day" | "month",
) =>
  until === "day"
    ? alert(db, telegram, now, "budget_day_100", dayOf(now), [
        "Daily budget used up: the chat is paused until 00:00 UTC.",
      ])
    : alert(db, telegram, now, "budget_month_100", monthOf(now), [
        "Monthly budget used up: the chat is paused until next month.",
      ]);

/** Anthropic or AI Gateway refused a call: a revoked key, a spend cap upstream, an outage. */
export const upstreamError = (
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  status: number | "connection",
  paused: boolean,
) =>
  alert(db, telegram, now, "upstream_error", hourOf(now), [
    status === "connection"
      ? "Anthropic / AI Gateway unreachable."
      : `Anthropic / AI Gateway answered ${String(status)}${paused ? " (spend cap upstream: chat paused)" : ""}.`,
    "401: key disabled or rotated. 429: spend cap or rate limit. 5xx: outage.",
  ]);

/** Per-hour ceiling of a spike counter: past it the count stops, so an attack costs no more
 *  D1 writes than this; any threshold below it still trips. */
export const STAT_CAP = 100;

/** Counts one refusal in the current hour, for the hourly spike check. */
export const countStat = (db: D1Database, kind: SpikeKind, now: number) =>
  consume(db, `stat:${kind}`, windows.hour, STAT_CAP, now);
