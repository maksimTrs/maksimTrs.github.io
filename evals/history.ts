// The earlier turns of a conversation case (`vars.history` in cases.yaml), for provider.ts.
// A module of its own with no runtime imports, so `node --test` loads it as it is.
import type { Turn } from "../worker/src/chat-params.ts";

/**
 * `vars.history` is a JSON string, not a YAML list: promptfoo turns an array var into one test
 * per item. The Worker sends the same turns from D1 (worker/src/history.ts). A malformed value
 * fails the case loudly instead of silently asking without history.
 */
export function historyFrom(value: unknown): Turn[] {
  if (value === undefined) return [];
  let turns: unknown;
  try {
    turns = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    turns = null;
  }
  const valid =
    Array.isArray(turns) &&
    turns.every(
      (t: Partial<Turn>) =>
        (t.role === "user" || t.role === "assistant") && typeof t.text === "string",
    );
  if (!valid) throw new Error(`vars.history is not a list of {role, text} turns: ${String(value)}`);
  return turns as Turn[];
}
