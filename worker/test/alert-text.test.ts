import { describe, expect, it } from "vitest";
import {
  budgetDay50,
  budgetExhausted,
  budgetMonth,
  COMMANDS,
  digest,
  render,
  spike,
  TELEGRAM_LIMIT,
  upstreamError,
  type AlertText,
  type UpstreamFailure,
} from "../src/alert-text";

// Every alert is a small runbook the owner can act on from the phone: valid Telegram HTML,
// commands ready to copy, a hint for when wrangler is logged out — and nothing personal.

const NOW = Date.UTC(2026, 11, 8, 14, 5);

const failure = (f: Partial<UpstreamFailure>): UpstreamFailure => ({
  status: 500,
  source: "anthropic",
  message: "",
  paused: false,
  ...f,
});

const DIGEST = {
  day: "2026-12-07",
  daySpent: 12_000_000,
  dayCap: "0.15",
  monthSpent: 120_000_000,
  monthCap: "4.00",
  questions: 12,
  spikes: [{ label: "429", total: 3 }],
  chatOn: true,
};

const ALL: [string, AlertText][] = [
  ["budget_day_50", budgetDay50(75_000_000, 150_000_000, 101)],
  ["budget_month_50", budgetMonth(50, 2_000_000_000, 4_000_000_000)],
  ["budget_month_80", budgetMonth(80, 3_200_000_000, 4_000_000_000)],
  ["budget_day_100", budgetExhausted("day")],
  ["budget_month_100", budgetExhausted("month")],
  ["upstream 401 anthropic", upstreamError(failure({ status: 401 }))],
  [
    "upstream 401 gateway",
    upstreamError(failure({ status: 401, source: "gateway" })),
  ],
  [
    "upstream paused",
    upstreamError(failure({ status: 429, source: "gateway", paused: true })),
  ],
  ["upstream 429", upstreamError(failure({ status: 429 }))],
  ["upstream 529", upstreamError(failure({ status: 529 }))],
  [
    "upstream connection",
    upstreamError(failure({ status: "connection", source: "network" })),
  ],
  ["upstream 400", upstreamError(failure({ status: 400 }))],
  ["spike_429", spike("spike_429", "25", 20, ["0", "3", "25"])],
  [
    "spike_turnstile_fail",
    spike("spike_turnstile_fail", "100+", 20, ["0", "0", "100+"]),
  ],
  ["spike_sessions", spike("spike_sessions", "11", 10, ["1", "2", "11"])],
  ["spike_429 live", spike("spike_429", "21", 20, ["0", "3", "5"], true)],
  ["digest on", digest(DIGEST)],
  ["digest off", digest({ ...DIGEST, chatOn: false })],
];

const ALLOWED = /^<\/?(b|i|code|pre|blockquote( expandable)?)>$/;

describe.each(ALL)("%s", (name, text) => {
  const html = render(name.split(" ")[0] ?? name, NOW, text);

  it("fits one Telegram message", () => {
    expect(html.length).toBeLessThan(TELEGRAM_LIMIT);
  });

  it("uses only Telegram HTML tags, each one closed", () => {
    const tags = html.match(/<[^>]*>/g) ?? [];
    for (const tag of tags) expect(tag).toMatch(ALLOWED);
    const opened = tags.filter((t) => !t.startsWith("</")).length;
    expect(tags.length - opened).toBe(opened);
    // A bare & or < outside a tag would make Telegram refuse the whole message.
    expect(html.replace(/<[^>]*>/g, "")).not.toMatch(/&(?!amp;|lt;|gt;)|</);
  });

  it("names the kind and the time", () => {
    expect(html).toContain("· 2026-12-08 14:05 UTC");
  });

  it("explains where to run wrangler and what to do when logged out", () => {
    if (!html.includes("npx wrangler")) return;
    expect(html).toContain("Git Bash");
    expect(html).toContain("<code>npx wrangler login</code>");
    expect(html).toContain("<blockquote expandable>");
  });
});

describe("what each alert tells to do", () => {
  const html = (kind: string, text: AlertText) => render(kind, NOW, text);
  const escaped = (cmd: string) =>
    cmd.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  it("budget and spikes carry the kill switch, ready to copy", () => {
    for (const text of [
      budgetDay50(75_000_000, 150_000_000, 1),
      spike("spike_429", "25", 20, ["0", "0", "25"]),
    ]) {
      expect(html("k", text)).toContain(`<pre>${COMMANDS.chatOff}</pre>`);
      expect(html("k", text)).toContain(COMMANDS.chatOn);
    }
  });

  it("a used-up day cap says the pause is already on: no kill switch", () => {
    expect(html("k", budgetExhausted("day"))).not.toContain(COMMANDS.chatOff);
  });

  it("a rejected key points to the right secret, with the hidden-input hint", () => {
    const anthropic = html("k", upstreamError(failure({ status: 401 })));
    expect(anthropic).toContain(
      `<pre>${escaped(COMMANDS.secretPut("ANTHROPIC_API_KEY"))}</pre>`,
    );
    expect(anthropic).toContain("Ввод не виден");
    const gateway = html(
      "k",
      upstreamError(failure({ status: 401, source: "gateway" })),
    );
    expect(gateway).toContain(escaped(COMMANDS.secretPut("CF_AIG_TOKEN")));
  });

  it("an outage needs no kill switch and no secret", () => {
    const outage = html("k", upstreamError(failure({ status: 503 })));
    expect(outage).not.toContain(COMMANDS.chatOff);
    expect(outage).not.toContain("secret put");
  });

  it("the upstream message is escaped and cut to 200 characters", () => {
    const text = html(
      "k",
      upstreamError(
        failure({ status: 400, message: `<script>&${"x".repeat(500)}` }),
      ),
    );
    expect(text).toContain("&lt;script&gt;&amp;");
    expect(text).not.toContain("x".repeat(200));
  });

  it("the digest offers to switch the chat on only while it is off", () => {
    expect(html("k", digest(DIGEST))).not.toContain(COMMANDS.chatOn);
    expect(html("k", digest({ ...DIGEST, chatOn: false }))).toContain(
      COMMANDS.chatOn,
    );
  });

  it("a false alarm can raise exactly the threshold that tripped", () => {
    expect(
      html("k", spike("spike_turnstile_fail", "45", 20, ["0", "0", "45"])),
    ).toContain(COMMANDS.setting("alert_turnstile_fails_per_hour", "40"));
  });
});
