#!/usr/bin/env bash
# Append the tail of a job's log to the job summary, so the failure reason is on the run page.
# Usage: summary-on-failure.sh <title> <log-file> [lines]
set -euo pipefail

title="$1"
log="$2"
lines="${3:-60}"

{
  echo "### ❌ ${title}"
  echo
  echo "Last ${lines} lines of output (full log is in the run's artifacts):"
  echo
  echo '```text'
  # Strip ANSI colors; neutralise fences so log text cannot close the code block.
  tail -n "${lines}" "${log}" | sed -e 's/\x1b\[[0-9;]*m//g' -e 's/```/` ` `/g'
  echo '```'
} >> "${GITHUB_STEP_SUMMARY}"
