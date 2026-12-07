// The one cron trigger (`0 * * * *`; Workers Free allows 5 per account): every hour the spike
// checks over the hour that just ended; at 05:00 UTC the daily digest, then the cleanup. The
// digest goes first: it sums the day's spike counters, which the cleanup then removes.

import {
  alert,
  dayOf,
  hourOf,
  STAT_CAP,
  telegramOf,
  type SpikeKind,
  type Telegram,
} from "./alerts";
import * as text from "./alert-text";
import { periodsAt } from "./budget";
import { deleteExpired } from "./history";
import {
  deleteExpiredCounters,
  positiveInt,
  readSettings,
  windows,
} from "./limits";

export const DIGEST_HOUR_UTC = 5;

/** Spike kind → the `settings` row with its threshold per hour (not in code: repo is public). */
const SPIKES: Record<SpikeKind, { setting: string; label: string }> = {
  spike_429: { setting: "alert_429_per_hour", label: "ответов 429" },
  spike_turnstile_fail: {
    setting: "alert_turnstile_fails_per_hour",
    label: "отказов Turnstile",
  },
  spike_sessions: {
    setting: "alert_session_refusals_per_hour",
    label: "отказов в новой сессии",
  },
};
const SPIKE_KINDS = Object.keys(SPIKES) as SpikeKind[];

export async function hourly(env: Env, now: number): Promise<void> {
  const telegram = telegramOf(env);
  const settings = await readSettings(env.DB);
  // The hour that just ended: its counters were written with this end as their window.
  const hourEnd = Math.floor(now / windows.hour) * windows.hour;
  try {
    await checkSpikes(env.DB, telegram, settings, hourEnd);
  } catch (error) {
    console.error("cron: spike checks failed", error);
  }
  if (new Date(now).getUTCHours() !== DIGEST_HOUR_UTC) return;
  try {
    await digest(env.DB, telegram, settings, now, hourEnd);
  } catch (error) {
    console.error("cron: daily digest failed", error);
  }
  const [messages, counters] = await Promise.all([
    deleteExpired(env.DB, now),
    deleteExpiredCounters(env.DB, now),
  ]);
  console.log(JSON.stringify({ event: "cleanup", messages, counters }));
}

async function checkSpikes(
  db: D1Database,
  telegram: Telegram | null,
  settings: Record<string, string | undefined>,
  hourEnd: number,
): Promise<void> {
  // The hour that ended and the three before it: the alert shows the trend.
  const ends = [3, 2, 1, 0].map((i) => hourEnd - i * windows.hour);
  const keys = SPIKE_KINDS.flatMap((kind) =>
    ends.map((end) => `stat:${kind}:${String(end)}`),
  );
  const counts = await db
    .prepare(
      "SELECT key, count FROM counters WHERE key IN (SELECT value FROM json_each(?))",
    )
    .bind(JSON.stringify(keys))
    .all<{ key: string; count: number }>();
  const countAt = (kind: SpikeKind, end: number) =>
    counts.results.find((r) => r.key === `stat:${kind}:${String(end)}`)
      ?.count ?? 0;
  for (const kind of SPIKE_KINDS) {
    const threshold = positiveInt(settings[SPIKES[kind].setting]);
    if (threshold === null) {
      console.error(`cron: ${SPIKES[kind].setting} is missing in settings`);
      continue;
    }
    const count = countAt(kind, hourEnd);
    if (count <= threshold) continue;
    await alert(
      db,
      telegram,
      hourEnd,
      kind,
      hourOf(hourEnd - 1),
      text.spike(
        kind,
        capped(count),
        threshold,
        ends.slice(0, 3).map((end) => capped(countAt(kind, end))),
      ),
    );
  }
}

const capped = (n: number) => (n >= STAT_CAP ? `${String(n)}+` : String(n));

/** Yesterday's spend and refusals, month to date, and whether the chat is on. */
async function digest(
  db: D1Database,
  telegram: Telegram | null,
  settings: Record<string, string | undefined>,
  now: number,
  hourEnd: number,
): Promise<void> {
  const yesterday = now - windows.day;
  const day = periodsAt(yesterday).day;
  const month = periodsAt(now).month;
  const [spend, stats, questions] = await db.batch([
    db
      .prepare(
        "SELECT period, spent_nusd AS spent FROM budget WHERE period IN (?, ?)",
      )
      .bind(day, month),
    // Every counter still kept: the last cleanup ran 24 hours ago.
    db
      .prepare(
        "SELECT key, count FROM counters WHERE key LIKE 'stat:%' AND expires_at <= ?",
      )
      .bind(hourEnd),
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM messages WHERE role = 'user' AND created_at > ?",
      )
      .bind(yesterday),
  ]);
  const spent = (period: string) =>
    (spend?.results as { period: string; spent: number }[]).find(
      (r) => r.period === period,
    )?.spent ?? 0;
  const total = (kind: SpikeKind) =>
    (stats?.results as { key: string; count: number }[])
      .filter((r) => r.key.startsWith(`stat:${kind}:`))
      .reduce((sum, r) => sum + r.count, 0);
  await alert(
    db,
    telegram,
    now,
    "daily_digest",
    dayOf(now),
    text.digest({
      day: dayOf(yesterday),
      daySpent: spent(day),
      dayCap: settings.budget_day_usd ?? "?",
      monthSpent: spent(month),
      monthCap: settings.budget_month_usd ?? "?",
      questions:
        (questions?.results[0] as { count: number } | undefined)?.count ?? 0,
      spikes: SPIKE_KINDS.map((k) => ({
        label: SPIKES[k].label,
        total: total(k),
      })),
      chatOn: settings.chat_enabled === "on",
    }),
  );
}
