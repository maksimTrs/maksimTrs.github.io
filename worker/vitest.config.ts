import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside workerd with a local D1 per test file; migrations are the real ones.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Fixtures for the secrets; production values live in `wrangler secret`.
            TURNSTILE_SECRET: "test-turnstile-secret",
            SESSION_HMAC_KEY: "test-session-hmac-key",
            IP_HASH_SALT: "test-ip-hash-salt",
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
