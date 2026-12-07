import { env } from "cloudflare:workers";
import { visitorKey } from "../src/limits";
import { signSession } from "../src/session";
import { SITE } from "./call";

/** Test thresholds: small, so each layer trips in a few requests. Not the real values. */
export const SETTINGS = {
  chat_enabled: "on",
  session_messages_per_hour: "3",
  visitor_messages_per_day: "5",
  visitor_sessions_per_hour: "2",
  budget_day_usd: "1.00",
  budget_month_usd: "10.00",
  alert_429_per_hour: "20",
  alert_turnstile_fails_per_hour: "20",
  alert_session_refusals_per_hour: "10",
} as const;

export async function seedSettings(
  overrides: Partial<Record<keyof typeof SETTINGS, string | null>> = {},
) {
  // A null override leaves the row out, as a missing setting in production.
  const rows = Object.fromEntries(
    Object.entries({ ...SETTINGS, ...overrides }).filter(([, v]) => v !== null),
  );
  await env.DB.batch([
    env.DB.prepare("DELETE FROM settings"),
    ...Object.entries(rows).map(([key, value]) =>
      env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").bind(
        key,
        value,
      ),
    ),
  ]);
}

/** The address of requests that name none (chatRequest's default). */
export const DEFAULT_IP = "198.51.100.7";

/** The visitor key the Worker derives for `ip`. */
export const visitorOf = (ip: string) =>
  visitorKey(
    env.IP_HASH_SALT,
    new Request("https://worker.test", { headers: { "cf-connecting-ip": ip } }),
  );

/** A session token as /api/session issues it to `ip`: it works from that address only. */
export const freshSession = async (ip = DEFAULT_IP) =>
  (await signSession(env.SESSION_HMAC_KEY, Date.now(), await visitorOf(ip)))
    .token;

let visitorSeq = 0;
/** A distinct visitor (IP) per call, so tests don't share visitor counters. */
export const newVisitorIp = () => `203.0.113.${++visitorSeq}`;

/** POST /api/chat as a browser on the site would send it. */
export function chatRequest(
  token: string,
  { ip = DEFAULT_IP, message = "What does Maksim do?", ua = "test-agent" } = {},
): RequestInit {
  return {
    method: "POST",
    headers: {
      origin: SITE,
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "cf-connecting-ip": ip,
      "user-agent": ua,
    },
    body: JSON.stringify({ message }),
  };
}
