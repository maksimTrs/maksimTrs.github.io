"""PreToolUse hook: no access to .env secrets, no edits to linter configs."""

import pytest

SCRIPT = "protect_files.py"
BLOCKED = 2
ALLOWED = 0


def file_event(tool: str, path: str) -> dict:
    key = "notebook_path" if tool == "NotebookEdit" else "file_path"
    return {"hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {key: path}}


def shell_event(tool: str, command: str) -> dict:
    return {"hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {"command": command}}


@pytest.mark.parametrize("tool", ["Read", "Write", "Edit"])
@pytest.mark.parametrize("name", [".env", ".env.local", ".env.production"])
def test_env_file_access_is_blocked(run_hook, tmp_path, tool, name):
    result = run_hook(SCRIPT, file_event(tool, str(tmp_path / name)))

    assert result.returncode == BLOCKED
    assert ".env" in result.stderr


@pytest.mark.parametrize("tool", ["Read", "Write", "Edit"])
def test_env_example_is_allowed(run_hook, tmp_path, tool):
    result = run_hook(SCRIPT, file_event(tool, str(tmp_path / ".env.example")))

    assert result.returncode == ALLOWED


@pytest.mark.parametrize("tool", ["Write", "Edit"])
@pytest.mark.parametrize(
    "name",
    [
        "ruff.toml",
        ".pre-commit-config.yaml",
        ".gitleaks.toml",
        "eslint.config.js",
        ".prettierrc.json",
    ],
)
def test_linter_config_edit_is_blocked(run_hook, tmp_path, tool, name):
    result = run_hook(SCRIPT, file_event(tool, str(tmp_path / name)))

    assert result.returncode == BLOCKED
    assert name in result.stderr


def test_linter_config_read_is_allowed(run_hook, tmp_path):
    result = run_hook(SCRIPT, file_event("Read", str(tmp_path / "ruff.toml")))

    assert result.returncode == ALLOWED


@pytest.mark.parametrize("tool", ["Read", "Write", "Edit"])
def test_regular_file_is_allowed(run_hook, tmp_path, tool):
    result = run_hook(SCRIPT, file_event(tool, str(tmp_path / "src" / "app.py")))

    assert result.returncode == ALLOWED


@pytest.mark.parametrize("tool", ["Bash", "PowerShell"])
@pytest.mark.parametrize(
    "command",
    ["cat .env", "Get-Content ./.env.local", "echo KEY=1 >> .env", "cp .env.example .env"],
)
def test_shell_command_touching_env_is_blocked(run_hook, tool, command):
    result = run_hook(SCRIPT, shell_event(tool, command))

    assert result.returncode == BLOCKED


@pytest.mark.parametrize(
    "command",
    ["cat .env.example", "uv sync", "ls .venv", "node -e 'console.log(process.env.HOME)'"],
)
def test_shell_command_without_env_is_allowed(run_hook, command):
    result = run_hook(SCRIPT, shell_event("Bash", command))

    assert result.returncode == ALLOWED
