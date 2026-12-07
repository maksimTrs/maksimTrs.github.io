import { describe, expect, it } from "vitest";
import { availableIn, parseEvents, refusalFor, UNAVAILABLE } from "./chat";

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
