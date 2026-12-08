// The chat model id, read from config/models.yaml at build time: one place to change it.
import models from "../../config/models.yaml";
import { modelFor } from "./chat-params";

export const CHAT_MODEL = modelFor(models, "chat");
