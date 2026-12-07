import { exports } from "cloudflare:workers";

/** Sends a request to the Worker under test. */
export const call = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`https://worker.test${path}`, init));
