import { exports } from "cloudflare:workers";

export const SITE = "https://maksimtrs.github.io";

/** Sends a request to the Worker under test. */
export const call = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`https://worker.test${path}`, init));

/** A browser request from the site: JSON body, Origin of the site. */
export const post = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  call(path, {
    method: "POST",
    headers: { origin: SITE, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
