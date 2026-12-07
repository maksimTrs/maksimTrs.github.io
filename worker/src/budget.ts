// Global spend caps (PLAN section 4): the worst case of a call is reserved before the model
// is called, in one statement over both the day and the month row, so parallel requests
// cannot overspend between "check" and "book".

/** Claude Haiku 5.5 prices, nano-dollars per token (docs, checked 2026-12-06). */
const PRICE_NUSD = { input: 100, cacheWrite: 125, output: 500 } as const;

/** Output cap of one answer (`max_tokens`). */
export const MAX_OUTPUT_TOKENS = 400;
/** Upper bound of one prompt: system prompt + 6 history turns + the message. The prompt
 *  builder (stage 3.4) must stay under it, or the reserve would undercount. */
export const MAX_INPUT_TOKENS = 8_000;

/** Worst case of one call: the whole input billed as a cache write, the full output. */
export const worstCaseCostNusd = () =>
  MAX_INPUT_TOKENS * PRICE_NUSD.cacheWrite +
  MAX_OUTPUT_TOKENS * PRICE_NUSD.output;

export interface Periods {
  day: string;
  month: string;
}

export function periodsAt(now: number): Periods {
  const iso = new Date(now).toISOString();
  return { day: `day:${iso.slice(0, 10)}`, month: `month:${iso.slice(0, 7)}` };
}

export type Reservation =
  | { ok: true; periods: Periods; amount: number }
  | { ok: false; until: "day" | "month" };

export async function reserve(
  db: D1Database,
  now: number,
  limits: { dayNusd: number; monthNusd: number },
): Promise<Reservation> {
  const periods = periodsAt(now);
  const amount = worstCaseCostNusd();
  const [, update] = await db.batch<{ period: string }>([
    db
      .prepare("INSERT OR IGNORE INTO budget (period) VALUES (?1), (?2)")
      .bind(periods.day, periods.month),
    // Both rows or neither: the subquery counts the rows that still have room.
    db
      .prepare(
        `UPDATE budget SET reserved_nusd = reserved_nusd + ?3
         WHERE period IN (?1, ?2)
           AND (SELECT COUNT(*) FROM budget
                WHERE (period = ?1 AND spent_nusd + reserved_nusd + ?3 <= ?4)
                   OR (period = ?2 AND spent_nusd + reserved_nusd + ?3 <= ?5)) = 2
         RETURNING period`,
      )
      .bind(
        periods.day,
        periods.month,
        amount,
        limits.dayNusd,
        limits.monthNusd,
      ),
  ]);
  if (update?.results.length === 2) return { ok: true, periods, amount };
  // Refused: say which cap ran out, so the chat shows "tomorrow" or "next month".
  const day = await db
    .prepare(
      "SELECT spent_nusd + reserved_nusd AS used FROM budget WHERE period = ?",
    )
    .bind(periods.day)
    .first<{ used: number }>();
  return {
    ok: false,
    until: (day?.used ?? 0) + amount > limits.dayNusd ? "day" : "month",
  };
}

/** Books the actual cost and drops the reserve; called in `finally`, cost 0 on failure. */
export async function settle(
  db: D1Database,
  reservation: { periods: Periods; amount: number },
  costNusd: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE budget
       SET reserved_nusd = MAX(reserved_nusd - ?3, 0), spent_nusd = spent_nusd + ?4
       WHERE period IN (?1, ?2)`,
    )
    .bind(
      reservation.periods.day,
      reservation.periods.month,
      reservation.amount,
      costNusd,
    )
    .run();
}
