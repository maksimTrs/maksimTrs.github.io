# ai-factory

Portfolio site with an AI chat about the owner's resume, plus the full AI harness around it
(local hooks → CI → evals → observability).

## Where things are

- `PLAN.md`, `TASKS.md`, `docs/alerting.md`, `design/` — local only (git-ignored): strategy,
  step log, alerting runbook, mockups. Read `PLAN.md` section 0 before starting a step.
- `content/resume.md` — resume source for the site and the chat. Public: no phone, date of
  birth, or email except the CV's contact address (`CV_EMAIL` in `site/test/pii.ts`; the chat's
  prompt leaves it out).
- `site/` — the site (Astro + TypeScript), deployed to GitHub Pages by `.github/workflows/deploy.yml`.
- `.claude/hooks/` — Claude Code hooks (Python, stdlib only), tests in `tests/hooks/`.

## Commands

- Tests: `uv run pytest --cache-clear`
- Site (in `site/`): `npm run dev` / `build` / `check` / `lint` / `format` / `test` (Vitest) / `pdf` (prints `/cv` into `dist/`, needs `build`) / `e2e` (Playwright, needs `build` and `pdf`; screenshot specs run only on Linux) / `e2e:screenshots` (re-render screenshot baselines in the Playwright Docker image) / `lighthouse` (Lighthouse CI on `dist/`, all categories ≥ 90)
- All pre-commit checks: `uv run pre-commit run --all-files`
- Lint / format Python: `uv run ruff check --fix .` / `uv run ruff format .`

## Rules

- Never read or write `.env*` (except `.env.example`); a hook blocks it.
- Never edit linter configs (`ruff.toml`, `.pre-commit-config.yaml`, `.gitleaks.toml`, `site/eslint.config.js`, `site/.prettierrc.json`) to make
  a check pass; fix the code. A hook blocks it — ask the user if the config really must change.
- Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`, `ci:`).
- The repo will be public: no personal data, secrets or budget/alert thresholds in tracked files.
