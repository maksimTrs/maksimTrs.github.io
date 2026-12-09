import { describe, expect, it } from "vitest";
import {
  availableIn,
  parseEvents,
  readSaved,
  refusalFor,
  SAVED_KEY,
  UNAVAILABLE,
  writeSaved,
  type SavedChat,
} from "./chat";

describe("parseEvents", () => {
  it("reads complete events and keeps the unfinished tail", () => {
    const { events, rest } = parseEvents(
      'event: text\ndata: {"text":"Hel"}\n\nevent: text\ndata: {"text":"lo"}\n\nevent: do',
    );
    expect(events).toEqual([
      { event: "text", data: { text: "Hel" } },
      { event: "text", data: { text: "lo" } },
    ]);
    expect(rest).toBe("event: do");
  });

  it("joins an event split across chunks", () => {
    const first = parseEvents('event: done\ndata: {"stopRea');
    expect(first.events).toEqual([]);
    const second = parseEvents(`${first.rest}son":"end_turn"}\n\n`);
    expect(second.events).toEqual([
      { event: "done", data: { stopReason: "end_turn" } },
    ]);
  });

  it("accepts CRLF and skips a malformed event", () => {
    const { events } = parseEvents(
      'event: text\r\ndata: {oops\r\n\r\nevent: text\r\ndata: {"text":"ok"}\r\n\r\n',
    );
    expect(events).toEqual([{ event: "text", data: { text: "ok" } }]);
  });
});

describe("refusalFor", () => {
  it("locks the input for the rate-limit window, rounded up to minutes", () => {
    expect(refusalFor(429, { error: "rate_limited" }, "181")).toMatchObject({
      kind: "rate-limited",
      lockedPlaceholder: "Available again in 4 min",
      unlockAfter: 181,
    });
  });

  it("says the visitor's daily limit is reached, not 'a few minutes'", () => {
    // 361 minutes: the visitor's day window ends at 00:00 UTC.
    const refusal = refusalFor(
      429,
      { error: "rate_limited", scope: "visitor" },
      "21660",
    );
    expect(refusal).toMatchObject({
      kind: "rate-limited",
      lockedPlaceholder: "Available again in 7 h",
      unlockAfter: 21660,
    });
    expect(refusal.message).toMatch(/daily limit/);
    expect(refusal.message).not.toMatch(/few minutes/);
  });

  it("keeps the short wording for the session's hourly limit", () => {
    expect(
      refusalFor(429, { error: "rate_limited", scope: "session" }, "181")
        .message,
    ).toMatch(/few minutes/);
  });

  it("tells a daily pause from a monthly one", () => {
    expect(
      refusalFor(503, { error: "paused", until: "day" }, null),
    ).toMatchObject({ kind: "paused", lockedPlaceholder: "Back tomorrow" });
    expect(
      refusalFor(503, { error: "paused", until: "month" }, null),
    ).toMatchObject({ kind: "paused", lockedPlaceholder: "Back next month" });
  });

  it("asks for a new session on 401", () => {
    expect(refusalFor(401, { error: "session required" }, null).kind).toBe(
      "session",
    );
  });

  it("answers anything else with state 06, input open", () => {
    for (const [status, body] of [
      [502, { error: "upstream error" }],
      [503, { error: "unavailable" }],
      [500, {}],
    ] as const) {
      const refusal = refusalFor(status, body, null);
      expect(refusal).toEqual(UNAVAILABLE);
      expect(refusal.lockedPlaceholder).toBeUndefined();
      expect(refusal.message).not.toMatch(/tomorrow/);
    }
  });
});

it("availableIn never shows 0 minutes", () => {
  expect(availableIn(5)).toBe("Available again in 1 min");
});

it("availableIn counts long waits in whole hours, rounded up", () => {
  expect(availableIn(89 * 60)).toBe("Available again in 89 min");
  expect(availableIn(90 * 60)).toBe("Available again in 2 h");
  expect(availableIn(361 * 60)).toBe("Available again in 7 h");
});

describe("readSaved / writeSaved", () => {
  /** A Storage backed by a Map, as sessionStorage behaves. */
  const memory = (): Storage => {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k) => map.get(k) ?? null,
      key: (i) => [...map.keys()][i] ?? null,
      removeItem: (k) => map.delete(k),
      setItem: (k, v) => map.set(k, v),
    };
  };
  const chat: SavedChat = {
    token: "t.s",
    expiresAt: 2_000,
    open: true,
    log: [
      { kind: "question", text: "Hi" },
      { kind: "answer", text: "Hello." },
    ],
  };

  it("round-trips a live session", () => {
    const storage = memory();
    writeSaved(storage, chat);
    expect(readSaved(storage, 1_000)).toEqual(chat);
  });

  it("drops an expired session", () => {
    const storage = memory();
    writeSaved(storage, chat);
    expect(readSaved(storage, 2_000)).toBeNull();
    expect(storage.getItem(SAVED_KEY)).toBeNull();
  });

  it("drops a malformed value and forgets on null", () => {
    const storage = memory();
    storage.setItem(SAVED_KEY, '{"token":1}');
    expect(readSaved(storage, 0)).toBeNull();
    writeSaved(storage, chat);
    writeSaved(storage, null);
    expect(readSaved(storage, 0)).toBeNull();
  });

  it("survives a storage that throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    expect(readSaved(broken, 0)).toBeNull();
    expect(() => writeSaved(broken, chat)).not.toThrow();
  });
});
