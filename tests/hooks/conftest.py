import json
import subprocess
import sys
from pathlib import Path

import pytest

HOOKS_DIR = Path(__file__).resolve().parents[2] / ".claude" / "hooks"


def _run(script: str, payload: dict) -> subprocess.CompletedProcess[str]:
    """Run a hook the way Claude Code does: JSON event on stdin, verdict in the exit code."""
    return subprocess.run(
        [sys.executable, str(HOOKS_DIR / script)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=60,
    )


@pytest.fixture
def run_hook():
    return _run
