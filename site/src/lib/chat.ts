// The chat's client side without the DOM: reading the Worker's event stream and turning
// its refusals into what the visitor sees (states 04–06 of design/mockups/ChatStates).

/** One server-sent event: `text` chunks, then `done`, or `error` if the stream broke. */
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
  body: { error?: unknown; until?: unknown },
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
      message:
        "You’ve asked a lot in a short time. Please try again in a few minutes.",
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

/** "Available again in 4 min", rounded up to whole minutes. */
export function availableIn(seconds: number): string {
  return `Available again in ${String(Math.ceil(seconds / 60))} min`;
}
