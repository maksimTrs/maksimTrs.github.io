// Owner alerts in Telegram (docs: PLAN section 4). The limits stop spending on their own;
// alerts are how the owner notices an attack within minutes and pulls the kill switch.
// A message holds numbers only — never visitor text, hashes or tokens — so Telegram does not
// become one more place that keeps personal data (PLAN section 6).

import * as text from "./alert-text";
import { periodsAt } from "./budget";
import { consume, windows } from "./limits";

export type { SpikeKind } from "./alert-text";
type SpikeKind = text.SpikeKind;

export type AlertKind =
  | "budget_day_50"
  | "budget_day_100"
  | "budget_month_50"
  | "budget_month_80"
  | "budget_month_100"
  | "upstream_error"
  | "prompt_leak"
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

/** A Telegram send that hangs must not hold the Worker: the alert is dropped instead. */
const SEND_TIMEOUT_MS = 5_000;

/**
 * Sends the alert once per kind and period. The row goes in first, so parallel requests that
 * cross the same threshold make one message; a failed send is logged and not retried
 * (retries during an attack would hit Telegram's rate limit and drown the next alert).
 */
export async function alert(
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  kind: AlertKind,
  period: string,
  body: text.AlertText,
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
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${telegram.token}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: telegram.chatId,
          text: text.render(kind, now, body),
          parse_mode: "HTML",
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      // Telegram's answer says what it refused (bad HTML, wrong chat id); it holds no secret.
      console.error(
        `alerts: Telegram answered ${String(res.status)}, ${kind} lost: ${(await res.text()).slice(0, 200)}`,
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
    const questions = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM messages WHERE role = 'user' AND created_at >= ?",
      )
      .bind(Date.parse(dayOf(now)))
      .first<{ n: number }>();
    await alert(
      db,
      telegram,
      now,
      "budget_day_50",
      dayOf(now),
      text.budgetDay50(day, caps.dayNusd, questions?.n ?? 0),
    );
  }
  for (const level of [50, 80] as const) {
    if (month * 100 >= caps.monthNusd * level) {
      await alert(
        db,
        telegram,
        now,
        `budget_month_${level}`,
        monthOf(now),
        text.budgetMonth(level, month, caps.monthNusd),
      );
    }
  }
}

/** A question refused by the D1 cap: the chat is paused until tomorrow or next month. */
export const budgetExhausted = (
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  until: "day" | "month",
) =>
  alert(
    db,
    telegram,
    now,
    until === "day" ? "budget_day_100" : "budget_month_100",
    until === "day" ? dayOf(now) : monthOf(now),
    text.budgetExhausted(until),
  );

/** Anthropic or AI Gateway refused a call: a revoked key, a spend cap upstream, an outage. */
export const upstreamError = (
  db: D1Database,
  telegram: Telegram | null,
  now: number,
  failure: text.UpstreamFailure,
) =>
  alert(
    db,
    telegram,
    now,
    "upstream_error",
    hourOf(now),
    text.upstreamError(failure),
  );

/** An answer started to print the prompt and was cut (src/leak.ts): once an hour at most. */
export const promptLeak = (
  db: D1Database,
  telegram: Telegram | null,
  now: number,
) => alert(db, telegram, now, "prompt_leak", hourOf(now), text.promptLeak());

/** Per-hour ceiling of a spike counter: past it the count stops, so an attack costs no more
 *  D1 writes than this; any threshold below it still trips. */
export const STAT_CAP = 100;

/**
 * Counts one refusal in the current hour. The refusal that takes the count past the threshold
 * sends the alert at once: the increment is atomic, so exactly one request sees that count.
 * The alert's period is this hour, as in the hourly cron, which then does not repeat it and
 * stays as the fallback for a threshold lowered mid-hour.
 */
export async function noteSpike(
  db: D1Database,
  telegram: Telegram | null,
  kind: SpikeKind,
  threshold: number | null,
  now: number,
): Promise<void> {
  const counted = await consume(
    db,
    `stat:${kind}`,
    windows.hour,
    STAT_CAP,
    now,
  );
  if (!counted.ok || threshold === null || counted.count !== threshold + 1)
    return;
  // The three hours before this one, oldest first: the alert shows the trend.
  const windowEnd = (Math.floor(now / windows.hour) + 1) * windows.hour;
  const ends = [3, 2, 1].map((i) => windowEnd - i * windows.hour);
  const { results } = await db
    .prepare(
      "SELECT key, count FROM counters WHERE key IN (SELECT value FROM json_each(?))",
    )
    .bind(JSON.stringify(ends.map((end) => `stat:${kind}:${String(end)}`)))
    .all<{ key: string; count: number }>();
  const previous = ends.map((end) =>
    cappedCount(
      results.find((r) => r.key === `stat:${kind}:${String(end)}`)?.count ?? 0,
    ),
  );
  await alert(
    db,
    telegram,
    now,
    kind,
    hourOf(now),
    text.spike(kind, cappedCount(counted.count), threshold, previous, true),
  );
}

/** A count that reached the cap is shown as "100+": the real number may be higher. */
export const cappedCount = (n: number) =>
  n >= STAT_CAP ? `${String(n)}+` : String(n);
