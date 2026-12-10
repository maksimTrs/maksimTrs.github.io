# CI on `main` — all checks green

The required checks of the ruleset on `main` (`.github/workflows/ci.yml`).

| | |
|---|---|
| Date | 2026-12-09 |
| Code | [`b19071d`](https://github.com/maksimTrs/maksimTrs.github.io/commit/b19071de07d0cba7524d8eff9d056faebbb14255) on `main` |
| Run | [48342314726](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48342314726) — GitHub deletes runs after 90 days; this file keeps the result |

| Job | What | Result |
|---|---|---|
| `lint` | every pre-commit hook: Ruff, Prettier, ESLint, YAML / TOML / JSON checks, gitleaks | passed |
| `test` | pytest: Claude Code hooks, harness evals script, trace backfill | 57 passed |
| `site` | Prettier, ESLint, `astro check`, Vitest (content parsers, graph and diagram data, PII check), build | 53 tests passed |
| `worker` | Prettier, ESLint, types, Vitest in the Workers runtime (limits, budget reserve, sessions, leak guard, alerts) | 222 tests passed |
| `e2e` | Playwright, desktop and mobile, with screenshot baselines | 148 passed |
| `lighthouse` | Lighthouse CI, mobile, every category ≥ 90 | see below |
| `gitleaks` | secret scan | no leaks, 0 findings |

## Lighthouse (mobile, threshold 90)

| Page | performance | accessibility | best practices | SEO |
|---|---|---|---|---|
| `/` | 100 | 100 | 100 | 100 |
| `/cv/` | 100 | 100 | 100 | 100 |
| `/privacy/` | 100 | 100 | 100 | 100 |

## Accessibility (axe, WCAG 2.2 A/AA)

0 violations on every checked screen, desktop and mobile — 12 checks:
`/`, `/cv/`, `/privacy/`, Under the hood opened, chat consent screen, chat conversation.
Spec: [`site/e2e/a11y.spec.ts`](../../site/e2e/a11y.spec.ts).
