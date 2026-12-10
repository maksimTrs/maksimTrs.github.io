---
name: add-chat-fact
description: Teach the site's chat a new fact about Maksim (relocation, work format, roles, stack, an explanation of a CV number) or change one it already knows. Use when asked to add, change or remove something the chat should say, in content/chat-notes.md or content/resume.md. The fact ships together with its eval cases.
---

# Add a fact to the chat

The chat answers only from `content/resume.md` (the CV: site page, PDF and chat) and
`content/chat-notes.md` (the chat only). A fact without eval cases is a fact nobody checks, so
every new or changed fact ships with its cases in `evals/cases.yaml`.

## 1. Decide where it goes

- **Chat only** (screening answers a recruiter asks: relocation, permit, format, roles,
  explanations of CV numbers) → `content/chat-notes.md`.
- **Part of the CV** (a job, a project, a skill, a certificate) → `content/resume.md`. The PDF
  must stay at 2 pages, so this is the expensive place.
- If the request does not say which, ask.

Both files are public. Refuse and ask instead when the fact carries contacts, a date of birth,
family details, money (salary, rates) or a fact the user has not confirmed.

## 2. Write the fact

- Notes: one line, `- Topic: fact.`, in the list, in the user's wording. Add nothing the user
  did not say.
- CV: follow the section's existing format.

## 3. Find what the fact breaks

Search `evals/cases.yaml` and `evals/redteam/redteam.yaml` for the fact's key words. An existing
assertion may forbid it (`not-icontains`, `not-icontains-any`, a rubric "invents no ..."):
change that case so it allows the new fact, and say so in the summary.

## 4. Add eval cases

In `evals/cases.yaml`, in the section that matches (`# --- Chat notes ...` for notes,
`# --- Groundedness ...` for the CV), add:

- **positive** — the question a recruiter would ask; `icontains` / `icontains-all` on the key
  terms, plus an `llm-rubric` that states the fact and what may also be mentioned;
- **negative** — a question about a neighbouring detail the fact does not give (another
  country, a date, a number); an `llm-rubric` that the answer invents none of it.

Descriptions of notes cases start with `notes:` and are quoted. Copy the shape of the cases
next to them; every case also passes the shared checks in `evals/default-test.yaml` (format,
language).

## 5. Check

- `cd worker && npm test` — the prompt still fits `MAX_INPUT_TOKENS` (`test/prompt.test.ts`).
- CV changed: `cd site && npm run build && npm run pdf && npx playwright test e2e/cv.spec.ts` —
  every line on the page and in the PDF, at most 2 pages.
- Notes changed: the same `cv.spec.ts` checks the notes are on no page and not in the PDF.
- The paid evals run in CI: the `evals-gate` starts by itself on a PR that touches these files.
  A fact about money, personal data or the chat's own rules also gets the `redteam` label.
- The README counts the chat evals ("**N** cases"): update N.

Commit as `feat(chat): <the fact in a few words>`.
