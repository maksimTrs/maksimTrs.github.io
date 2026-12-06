"""PostToolUse hook: format + autofix the edited Python file, report what's left."""

SCRIPT = "format_lint.py"
REPORTED_TO_CLAUDE = 2
OK = 0


def edit_event(path) -> dict:
    return {
        "hook_event_name": "PostToolUse",
        "tool_name": "Edit",
        "tool_input": {"file_path": str(path)},
    }


def test_python_file_is_formatted(run_hook, tmp_path):
    source = tmp_path / "module.py"
    source.write_text("x=1\n", encoding="utf-8")

    result = run_hook(SCRIPT, edit_event(source))

    assert result.returncode == OK, result.stderr
    assert source.read_text(encoding="utf-8") == "x = 1\n"


def test_fixable_lint_error_is_fixed(run_hook, tmp_path):
    source = tmp_path / "module.py"
    source.write_text("import os\n\nx = 1\n", encoding="utf-8")

    result = run_hook(SCRIPT, edit_event(source))

    assert result.returncode == OK, result.stderr
    assert "import os" not in source.read_text(encoding="utf-8")


def test_unfixable_lint_error_is_reported(run_hook, tmp_path):
    source = tmp_path / "module.py"
    source.write_text("print(undefined_name)\n", encoding="utf-8")

    result = run_hook(SCRIPT, edit_event(source))

    assert result.returncode == REPORTED_TO_CLAUDE
    assert "F821" in result.stderr


def test_non_python_file_is_untouched(run_hook, tmp_path):
    note = tmp_path / "notes.md"
    note.write_text("x=1   \n", encoding="utf-8")

    result = run_hook(SCRIPT, edit_event(note))

    assert result.returncode == OK
    assert note.read_text(encoding="utf-8") == "x=1   \n"
