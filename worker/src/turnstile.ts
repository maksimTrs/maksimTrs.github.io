// Server-side check of a Turnstile token: https://developers.cloudflare.com/turnstile/get-started/server-side-validation

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** The action the site sets on the widget; a token made for anything else is refused. */
export const TURNSTILE_ACTION = "start-chat";
/** Tokens are at most 2048 characters long. */
export const MAX_TOKEN_LENGTH = 2048;

export type Verdict = "passed" | "failed" | "unavailable";

interface SiteverifyResult {
  success: boolean;
  hostname?: string;
  action?: string;
  "error-codes"?: string[];
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  allowedHostnames: ReadonlySet<string>,
  remoteip: string | null,
): Promise<Verdict> {
  let result: SiteverifyResult;
  try {
    const res = await fetch(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        ...(remoteip ? { remoteip } : {}),
      }),
    });
    if (!res.ok) return "unavailable";
    result = await res.json<SiteverifyResult>();
  } catch {
    return "unavailable";
  }
  if (!result.success) {
    console.warn("turnstile: rejected", result["error-codes"]);
    return "failed";
  }
  // A token solved on another site, or for another action, is not ours.
  const ours =
    result.hostname !== undefined &&
    allowedHostnames.has(result.hostname) &&
    result.action === TURNSTILE_ACTION;
  return ours ? "passed" : "failed";
}
