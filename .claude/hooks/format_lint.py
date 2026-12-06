"""PostToolUse hook: format and autofix the Python file Claude just wrote.

ruff runs from the project venv (`python -m ruff`, version pinned in uv.lock) and picks up
`ruff.toml` by the file's location. What autofix can't solve goes to stderr with exit 2:
the edit already happened, so Claude Code only shows the message to Claude to fix it.
"""

import json
import subprocess
import sys
from pathlib import Path

PYTHON_SUFFIXES = frozenset({".py", ".pyi"})


def ruff(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "ruff", *args],
        capture_output=True,
        text=True,
        check=False,
    )


def main() -> int:
    event = json.load(sys.stdin)
    path = Path((event.get("tool_input") or {}).get("file_path", ""))
    if path.suffix not in PYTHON_SUFFIXES or not path.is_file():
        return 0

    ruff("format", "--force-exclude", str(path))
    lint = ruff("check", "--fix", "--force-exclude", "--output-format=concise", str(path))
    if lint.returncode != 0:
        print(f"ruff found problems autofix can't solve in {path}:", file=sys.stderr)
        print(lint.stdout.strip() or lint.stderr.strip(), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
