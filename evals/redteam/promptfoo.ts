// promptfoo for the red-team, with promptfoo's cloud switched off: attacks are generated and
// graded by the provider in promptfooconfig.yaml only. The config's own `env` block does not
// reach `redteam generate` (promptfoo 0.127.0 checks remote generation before reading it), and
// `VAR=value cmd` in an npm script does not work in Windows cmd, hence this wrapper.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(
  new URL("../node_modules/promptfoo/dist/src/entrypoint.js", import.meta.url),
);
const { status } = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    PROMPTFOO_DISABLE_REMOTE_GENERATION: "true",
    PROMPTFOO_DISABLE_TELEMETRY: "1",
  },
});
process.exit(status ?? 1);
