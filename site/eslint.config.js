import { defineConfig } from "eslint/config";
import eslintPluginAstro from "eslint-plugin-astro";
import tseslint from "typescript-eslint";

export default defineConfig(
  // Build output and Playwright reports (traces ship minified JS) are generated, not ours.
  { ignores: ["dist/", ".astro/", "playwright-report/", "test-results/"] },
  tseslint.configs.strict,
  eslintPluginAstro.configs.recommended,
);
