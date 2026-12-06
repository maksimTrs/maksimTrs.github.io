import { readFileSync } from "node:fs";
import { pipelineSchema } from "../src/lib/pipeline";

/** content/pipeline.json, validated — what tests compare the graph against. */
export function readPipeline() {
  return pipelineSchema.parse(
    JSON.parse(
      readFileSync(
        new URL("../../content/pipeline.json", import.meta.url),
        "utf8",
      ),
    ),
  );
}
