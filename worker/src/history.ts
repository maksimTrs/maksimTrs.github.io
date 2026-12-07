// Conversation turns in D1 (migration 0003). The prompt's history comes from here, not from
// the client: a client could otherwise write the assistant's past answers itself.
import { HISTORY_TURNS, type Turn } from "./model";

export async function loadHistory(
  db: D1Database,
  sid: string,
): Promise<Turn[]> {
  const { results } = await db
    .prepare(
      "SELECT role, text FROM messages WHERE sid = ? ORDER BY id DESC LIMIT ?",
    )
    .bind(sid, HISTORY_TURNS)
    .all<Turn>();
  return results.reverse();
}

/** Writes a question and its answer together: the history holds only complete pairs. */
export async function saveTurn(
  db: D1Database,
  sid: string,
  question: string,
  answer: string,
  now: number,
): Promise<void> {
  const insert = db.prepare(
    "INSERT INTO messages (sid, role, text, created_at) VALUES (?, ?, ?, ?)",
  );
  await db.batch([
    insert.bind(sid, "user", question, now),
    insert.bind(sid, "assistant", answer, now),
  ]);
}

/** "Delete conversation": every record of the session. Returns how many were removed. */
export async function deleteConversation(
  db: D1Database,
  sid: string,
): Promise<number> {
  const result = await db
    .prepare("DELETE FROM messages WHERE sid = ?")
    .bind(sid)
    .run();
  return result.meta.changes;
}

/** How long conversation text is kept (PLAN section 6, stated on /privacy). */
export const RETENTION_MS = 30 * 24 * 60 * 60_000;

/** The daily cleanup: removes records older than RETENTION_MS. Returns how many. */
export async function deleteExpired(
  db: D1Database,
  now: number,
): Promise<number> {
  const result = await db
    .prepare("DELETE FROM messages WHERE created_at < ?")
    .bind(now - RETENTION_MS)
    .run();
  return result.meta.changes;
}
