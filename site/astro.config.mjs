// @ts-check
import { defineConfig, envField } from "astro/config";

export default defineConfig({
  site: "https://maksimtrs.github.io",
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
        default: "https://ai-factory-chat.maksimtrs.workers.dev",
      }),
      TURNSTILE_SITE_KEY: envField.string({
        context: "client",
        access: "public",
        default: "0x4AAAAAAGj99NqehjZxFoqs",
      }),
    },
  },
});
