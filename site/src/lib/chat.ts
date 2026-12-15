// The chat's client side without the DOM: reading the Worker's event stream and turning
// its refusals into what the visitor sees (states 04–06 of design/mockups/ChatStates).

/** One server-sent event: `text` chunks, then `done`, `error` if the stream broke, or
 *  `withheld` if the answer started to print the prompt (the Worker cut it). */
export interface ChatEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * Splits a growing event-stream buffer into complete events. Returns them with the unparsed
 * rest, which waits for the next chunk.
 */
export function parseEvents(buffer: string): {
  events: ChatEvent[];
  rest: string;
} {
  const blocks = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: ChatEvent[] = [];
  for (const block of blocks) {
    let event = "message";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) continue;
    try {
      events.push({ event, data: JSON.parse(data) as Record<string, unknown> });
    } catch {
      // A malformed event is skipped; the stream's end decides the outcome.
    }
  }
  return { events, rest };
}

/** What the chat shows instead of an answer, and whether the input stays locked. */
export interface Refusal {
  kind: "rate-limited" | "paused" | "unavailable" | "too-long" | "session";
  message: string;
  /** Placeholder of the locked input; absent when the visitor may ask again at once. */
  lockedPlaceholder?: string;
  /** Seconds until the input unlocks by itself (rate limit). */
  unlockAfter?: number;
}

const ELSEWHERE =
  "Meanwhile, the CV below has everything, or reach out on LinkedIn.";

/** The refusal for a non-stream answer of /api/chat. */
export function refusalFor(
  status: number,
  body: { error?: unknown; until?: unknown; scope?: unknown },
  retryAfter: string | null,
): Refusal {
  if (status === 401) {
    return {
      kind: "session",
      message: "Your chat session has ended. Start a new one to keep asking.",
    };
  }
  if (status === 400) {
    return {
      kind: "too-long",
      message: "Please keep the question under 500 characters.",
    };
  }
  if (status === 429) {
    const seconds = Math.max(1, Number(retryAfter) || 60);
    return {
      kind: "rate-limited",
      // `visitor`: the day's messages from one address, until 00:00 UTC; `session`: the hour.
      message:
        body.scope === "visitor"
          ? `You’ve reached the daily limit of questions. ${ELSEWHERE}`
          : "You’ve asked a lot in a short time. Please try again in a few minutes.",
      lockedPlaceholder: availableIn(seconds),
      unlockAfter: seconds,
    };
  }
  if (status === 503 && body.error === "paused") {
    return body.until === "day"
      ? {
          kind: "paused",
          message: `The chat has reached today’s limit. It will be back tomorrow. ${ELSEWHERE}`,
          lockedPlaceholder: "Back tomorrow",
        }
      : {
          kind: "paused",
          message: `The chat has reached this month’s limit. It will be back next month. ${ELSEWHERE}`,
          lockedPlaceholder: "Back next month",
        };
  }
  return UNAVAILABLE;
}

/** State 06: the backend failed or is switched off. No promise of when it returns. */
export const UNAVAILABLE: Refusal = {
  kind: "unavailable",
  message: `The chat is temporarily unavailable. Please try again later. ${ELSEWHERE}`,
};

/** The visitor's own connection is down (navigator.onLine): not the backend's failure. */
export const OFFLINE: Refusal = {
  kind: "unavailable",
  message: "You seem to be offline. Check your connection and try again.",
};

/** In place of an answer the Worker withheld: whatever streamed before the cut is replaced. */
export const WITHHELD =
  "I can’t answer that. Ask me about Maksim’s experience or how this site is built.";

/** "Available again in 4 min", rounded up to whole minutes; from 90 minutes on, whole hours
 *  ("Available again in 7 h"), so the daily limit does not read as "361 min". */
export function availableIn(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes < 90
    ? `Available again in ${String(minutes)} min`
    : `Available again in ${String(Math.ceil(minutes / 60))} h`;
}

/** What the tab keeps across a reload (sessionStorage): the session, the visible messages
 *  and whether the chat was widened. Gone when the tab closes or the session expires. */
export interface SavedChat {
  token: string;
  /** ms since epoch, from the session's `expiresAt`. */
  expiresAt: number;
  open: boolean;
  log: { kind: string; text: string }[];
}

export const SAVED_KEY = "ask-about-maksim";

/** The saved chat, or null if there is none, it is malformed or its session has expired. */
export function readSaved(storage: Storage, now: number): SavedChat | null {
  try {
    const raw = storage.getItem(SAVED_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedChat>;
    const valid =
      typeof saved.token === "string" &&
      typeof saved.expiresAt === "number" &&
      saved.expiresAt > now &&
      Array.isArray(saved.log) &&
      saved.log.every(
        (m) => typeof m.kind === "string" && typeof m.text === "string",
      );
    if (valid) return { ...(saved as SavedChat), open: saved.open === true };
    storage.removeItem(SAVED_KEY);
  } catch {
    // Storage blocked or the value unreadable: start from the consent screen.
  }
  return null;
}

/** Saves the chat, or forgets it with `null`. Storage failures leave a working page. */
export function writeSaved(storage: Storage, chat: SavedChat | null): void {
  try {
    if (chat) storage.setItem(SAVED_KEY, JSON.stringify(chat));
    else storage.removeItem(SAVED_KEY);
  } catch {
    // Private mode or a full quota: the chat works, it just won't survive a reload.
  }
}
