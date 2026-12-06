/**
 * Re-renders the screenshot baselines (e2e/visual.spec.ts) in the same Playwright Linux image
 * CI runs, so a baseline made here matches CI pixel for pixel. Needs Docker.
 * The container gets its own node_modules: the host's may hold binaries for another OS.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const version = JSON.parse(
  readFileSync("node_modules/@playwright/test/package.json", "utf8"),
).version;
const repo = resolve("..");

const { status } = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--ipc=host",
    "-v",
    `${repo}:/work`,
    "-v",
    "/work/site/node_modules",
    "-w",
    "/work/site",
    `mcr.microsoft.com/playwright:v${version}-noble`,
    "sh",
    "-c",
    "npm ci --no-audit --no-fund && npm run build && npx playwright test e2e/visual.spec.ts --update-snapshots",
  ],
  { stdio: "inherit" },
);
process.exit(status ?? 1);
