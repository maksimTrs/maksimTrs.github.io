// Session token: base64url(JSON payload) "." base64url(HMAC-SHA256 of that part).
// Stateless: the signature proves the Worker issued it after a passed Turnstile challenge.
// `sid` is the session id later steps key their records by (limits, history, deletion).
// `vis` is the visitor key (limits.ts) it was issued to: the token works from that address only.

export const SESSION_TTL_MS = 60 * 60_000;

export interface Session {
  sid: string;
  /** Expiry, ms since epoch. */
  exp: number;
  /** Visitor key of the address the session was issued to. */
  vis: string;
}

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array) =>
  bytes.toBase64({ alphabet: "base64url", omitPadding: true });

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> | null => {
  try {
    return Uint8Array.fromBase64(text, { alphabet: "base64url" });
  } catch {
    return null;
  }
};

const hmacKey = (secret: string) =>
  crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

/** Issues a session that expires SESSION_TTL_MS after `now`. */
export async function signSession(
  secret: string,
  now: number,
  visitor: string,
): Promise<{ token: string; session: Session }> {
  const session: Session = {
    sid: crypto.randomUUID(),
    exp: now + SESSION_TTL_MS,
    vis: visitor,
  };
  const payload = toBase64Url(encoder.encode(JSON.stringify(session)));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(payload),
  );
  return {
    token: `${payload}.${toBase64Url(new Uint8Array(signature))}`,
    session,
  };
}

/** The session behind `token`, or null if it is malformed, forged, expired or was issued to
 *  another visitor. */
export async function verifySession(
  secret: string,
  token: string,
  now: number,
  visitor: string,
): Promise<Session | null> {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return null;
  // crypto.subtle.verify compares in constant time.
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signatureBytes,
    encoder.encode(payload),
  );
  if (!valid) return null;
  const payloadBytes = fromBase64Url(payload);
  if (!payloadBytes) return null;
  const session = JSON.parse(new TextDecoder().decode(payloadBytes)) as Session;
  return session.exp > now && session.vis === visitor ? session : null;
}
