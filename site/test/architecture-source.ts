import { readFileSync } from "node:fs";
import { architectureSchema } from "../src/lib/architecture";

/** content/architecture.json, validated — what tests compare the diagram against. */
export function readArchitecture() {
  return architectureSchema.parse(
    JSON.parse(
      readFileSync(
        new URL("../../content/architecture.json", import.meta.url),
        "utf8",
      ),
    ),
  );
}
