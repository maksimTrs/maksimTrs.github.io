// @ts-check
import { defineConfig, envField } from "astro/config";

// The chat backend: the default of CHAT_API_URL below, and the one origin the page may call.
const CHAT_API = "https://ai-factory-chat.maksimtrs.workers.dev";
// Turnstile: its script, its iframe and its calls (PLAN stage 7).
const TURNSTILE = "https://challenges.cloudflare.com";

export default defineConfig({
  site: "https://maksimtrs.github.io",
  // PLAN stage 7: a Content-Security-Policy <meta> on every page. GitHub Pages sets no headers,
  // so frame-ancestors, report-to and sandbox (header-only) are out of reach. Astro hashes the
  // page's own scripts and styles; GSAP and the chat are bundled, never from a CDN.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        `connect-src 'self' ${CHAT_API} ${TURNSTILE}`,
        `frame-src ${TURNSTILE}`,
        "img-src 'self' data:",
        // Vite inlines the smallest font files as data: URIs; a font cannot run code.
        "font-src 'self' data:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      scriptDirective: { resources: ["'self'", TURNSTILE] },
      styleDirective: {
        // Inline style="" attributes (layout values in the components); <style> stays hashed.
        resources: [
          "'self'",
          { resource: "'unsafe-inline'", kind: "attribute" },
        ],
      },
    },
  },
  env: {
    schema: {
      // Is the chat shown to every visitor? Off until the red team (stage 7); with it off,
      // `?chat=1` still shows the chat to the owner and to previews.
      CHAT_PUBLIC: envField.boolean({
        context: "client",
        access: "public",
        default: false,
      }),
      // Where the chat backend lives, and the Turnstile widget it checks. Both are public.
      CHAT_API_URL: envField.string({
        context: "client",
        access: "public",
        default: CHAT_API,
      }),
      TURNSTILE_SITE_KEY: envField.string({
        context: "client",
        access: "public",
        default: "0x4AAAAAAGj99NqehjZxFoqs",
      }),
    },
  },
});
