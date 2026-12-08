import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { readFile } from "node:fs/promises";
import { defineConfig, type Plugin } from "vitest/config";

/** wrangler.jsonc bundles *.md and *.yaml as text modules (`rules`); Vite needs the same. */
const textModules: Plugin = {
  name: "text-modules",
  enforce: "pre",
  async load(id) {
    if (!/\.(md|yaml)$/.test(id)) return null;
    return `export default ${JSON.stringify(await readFile(id, "utf8"))};`;
  },
};

// Tests run inside workerd with a local D1 per test file; migrations are the real ones.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      textModules,
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Fixtures for the secrets; production values live in `wrangler secret`.
            TURNSTILE_SECRET: "test-turnstile-secret",
            SESSION_HMAC_KEY: "test-session-hmac-key",
            IP_HASH_SALT: "test-ip-hash-salt",
            ANTHROPIC_API_KEY: "test-anthropic-key",
            CF_AIG_TOKEN: "test-aig-token",
            CF_ACCOUNT_ID: "test-account",
            TELEGRAM_BOT_TOKEN: "test-bot-token",
            TELEGRAM_CHAT_ID: "4242",
            LANGFUSE_PUBLIC_KEY: "pk-lf-test",
            LANGFUSE_SECRET_KEY: "sk-lf-test",
          },
        },
      }),
    ],
    test: {
      include: ["test/**/*.test.ts"],
      setupFiles: ["./test/apply-migrations.ts"],
    },
  };
});
