import { env } from "cloudflare:workers";
import { signSession } from "../src/session";
import { SITE } from "./call";

/** Test thresholds: small, so each layer trips in a few requests. Not the real values. */
export const SETTINGS = {
  session_messages_per_hour: "3",
  visitor_messages_per_day: "5",
  visitor_sessions_per_hour: "2",
  budget_day_usd: "1.00",
  budget_month_usd: "10.00",
} as const;

export async function seedSettings(
  overrides: Partial<Record<keyof typeof SETTINGS, string>> = {},
) {
  const rows = { ...SETTINGS, ...overrides };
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

export const freshSession = async () =>
  (await signSession(env.SESSION_HMAC_KEY, Date.now())).token;

let visitorSeq = 0;
/** A distinct visitor (IP) per call, so tests don't share visitor counters. */
export const newVisitorIp = () => `203.0.113.${++visitorSeq}`;

/** POST /api/chat as a browser on the site would send it. */
export function chatRequest(
  token: string,
  {
    ip = "198.51.100.7",
    message = "What does Maksim do?",
    ua = "test-agent",
  } = {},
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
