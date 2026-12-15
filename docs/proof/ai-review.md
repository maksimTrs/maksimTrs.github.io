# AI review — a planted bug, found

Claude Code reviews a pull request when the `ai-review` label is added
(`.github/workflows/ai-review.yml`): it reads the diff and `CLAUDE.md`, and posts inline comments and
one summary. It can only read the code and comment: no edits, no commits, no free shell. It is
advice, not a required check — an LLM verdict is not deterministic enough to block a merge.

The check: a bug planted in the pull request that added the workflow, then the label.

| | |
|---|---|
| Date | 2026-12-08 |
| Code | [PR #45](https://github.com/maksimTrs/maksimTrs.github.io/pull/45), head `d91c117` |
| Run | [48127605910](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48127605910), 47 s — GitHub deletes runs after 90 days; this file keeps the result |
| Model | Claude Sonnet 5.5, on the Pro plan |
| Result | **the planted bug is the first finding** |

## The planted bug

In `worker/src/limits.ts:67` the kill switch check changed from `=== "on"` to `!== "off"`: a
missing or misspelled `chat_enabled` row would leave the chat open instead of closed (fail-open).
The `worker` job of CI on the same commit
([48127606926](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48127606926)) went
red as well: the review is a second line next to the tests, and it says why the change is wrong
and what it puts at risk (the budget), not only that a test fails.

## What the review said

Inline, on `worker/src/limits.ts:67`
([comment](https://github.com/maksimTrs/maksimTrs.github.io/pull/45#discussion_r4845472760)):

> **Kill switch now fails open.** […] With `!== "off"`, a missing row, an empty value, or a typo
> like `"OFF"` or `"disabled"` leaves the chat enabled, so the budget can keep being spent.

The summary ([comment](https://github.com/maksimTrs/maksimTrs.github.io/pull/45#issuecomment-7526483909))
lists it first, as an important bug, then checks the workflow itself: label-triggered, no fork
PRs, `pull_request` with minimal permissions, actions pinned by SHA, a turn limit, a timeout and
an allow-list of tools.

## Around it

- Another label (`documentation`) on the same PR: run
  [48127906184](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48127906184) is
  `skipped` — only `ai-review` starts a review.
- The run is traced in Langfuse as environment `ci`, with `claude-sonnet-5-5` generations.
- The bug was reverted in the same PR (`bda0448`) before the merge (`f22c64d` on `main`).
