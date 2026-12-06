"""PreToolUse hook: keep Claude away from secrets and linter configs.

Blocks (exit 2, reason on stderr — Claude Code shows it to Claude):
- any Read/Write/Edit of `.env` / `.env.*` except `.env.example`;
- Write/Edit of linter configs: fixing the code is the job, not loosening the check;
- shell commands (Bash, PowerShell) that mention a `.env` file — a heuristic, not a sandbox.
"""

import json
import re
import sys
from pathlib import PureWindowsPath

ENV_TEMPLATE = ".env.example"
LINTER_CONFIGS = frozenset(
    {
        "ruff.toml",
        ".pre-commit-config.yaml",
        ".gitleaks.toml",
        "eslint.config.js",
        ".prettierrc.json",
    }
)
FILE_TOOLS = frozenset({"Read", "Write", "Edit", "NotebookEdit"})
EDIT_TOOLS = frozenset({"Write", "Edit", "NotebookEdit"})
SHELL_TOOLS = frozenset({"Bash", "PowerShell"})
# `.env` or `.env.<suffix>` as a standalone path token: not `.venv`, not `process.env`.
ENV_IN_COMMAND = re.compile(r"(?<![\w.-])\.env(?:\.[\w-]+)?(?![\w-])")


def is_env_file(name: str) -> bool:
    return name != ENV_TEMPLATE and (name == ".env" or name.startswith(".env."))


def check(tool: str, tool_input: dict) -> str | None:
    """Return the reason to block, or None to let the normal permission flow decide."""
    if tool in FILE_TOOLS:
        path = tool_input.get("file_path") or tool_input.get("notebook_path") or ""
        name = PureWindowsPath(path).name  # handles both `\` and `/` separators
        if is_env_file(name):
            return f"Access to {name} is blocked: secrets stay out of the session."
        if tool in EDIT_TOOLS and name in LINTER_CONFIGS:
            return f"Editing {name} is blocked: fix the code, or ask the user to change the config."
    if tool in SHELL_TOOLS:
        command = tool_input.get("command", "")
        hits = [m for m in ENV_IN_COMMAND.findall(command) if m != ENV_TEMPLATE]
        if hits:
            return f"Shell command touches {hits[0]}: secrets stay out of the session."
    return None


def main() -> int:
    event = json.load(sys.stdin)
    reason = check(event.get("tool_name", ""), event.get("tool_input") or {})
    if reason:
        print(reason, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
