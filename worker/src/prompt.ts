// The system prompt (PLAN section 5), built from content/ at bundle time.
import notes from "../../content/chat-notes.md";
import pipeline from "../../content/pipeline.json";
import resume from "../../content/resume.md";
import { buildSystemPrompt } from "./chat-params";

export const SYSTEM_PROMPT = buildSystemPrompt(resume, notes, pipeline);
