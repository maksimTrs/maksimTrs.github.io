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
    },
  },
});
