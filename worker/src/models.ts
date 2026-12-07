// The chat model id, read from config/models.yaml at build time: one place to change it.
import models from "../../config/models.yaml";

/** The value of a top-level `alias: model-id` line. */
function modelFor(alias: string): string {
  for (const line of models.split(/\r?\n/)) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (key === alias && value && /^[\w.-]+$/.test(value)) return value;
  }
  throw new Error(`config/models.yaml has no "${alias}" model`);
}

export const CHAT_MODEL = modelFor("chat");
