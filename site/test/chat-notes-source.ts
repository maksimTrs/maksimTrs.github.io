import { readFileSync } from "node:fs";

/** The facts of content/chat-notes.md — for the chat only, so tests check the site has none. */
export function readChatNotes(): string[] {
  return readFileSync(
    new URL("../../content/chat-notes.md", import.meta.url),
    "utf8",
  )
    .split(/\r?\n/)
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
}
