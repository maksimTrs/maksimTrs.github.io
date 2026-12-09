# Maksim Tarasov — a CV that answers questions

[![CI](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/ci.yml/badge.svg)](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/ci.yml)
[![Evals](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/evals.yml/badge.svg)](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/evals.yml)
[![Deploy](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/deploy.yml/badge.svg)](https://github.com/maksimTrs/maksimTrs.github.io/actions/workflows/deploy.yml)

**[maksimtrs.github.io](https://maksimtrs.github.io)** — a portfolio site with an AI chat grounded in
the CV, and the AI-engineering harness that builds, tests and watches it.

<!-- VIDEO: the user-attachments URL of the site walkthrough video goes on this line (uploaded via the GitHub web editor) -->

![Architecture: delivery, runtime and observability of the site](docs/assets/architecture.svg)

## What is inside

| Part | How |
|---|---|
| Site | Astro + TypeScript on GitHub Pages; the CV page and its PDF are built from one `content/resume.md` |
| Chat | Cloudflare Worker → AI Gateway → Claude Haiku 5.5; answers only from the CV, in the visitor's language |
| Guard rails | Consent + Turnstile → signed session → per-session and per-IP limits and an atomic budget reserve in D1 → AI Gateway spend limit; alerts to Telegram |
| Harness | Claude Code with project hooks (format/lint on write, protected files), tested with pytest |
| CI | lint, unit, e2e with screenshot baselines, axe, Lighthouse, gitleaks; Claude Code review on a label |
| Evals | promptfoo with an LLM judge on every chat change; red team and harness evals on a label |
| Observability | OpenTelemetry → Langfuse for local, CI and prod; prod traces carry no message text |

## Numbers

| | | proof |
|---|---|---|
| Chat evals in the gate | **40** cases, every chat change | [40 / 40 passed](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48322987222) |
| Red-team attacks | **84** (prompt leaks, injection, invented facts) | [84 / 84 passed](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48234273262) |
| Harness evals for Claude Code | **6** | [6 / 6 passed](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48144917549) |
| Lighthouse | **≥ 90** in all four categories | [CI on `main`](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48342314726) |
| axe violations allowed | **0** | [CI on `main`](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48342314726) |

The chat model was picked by data — the same evals, prompt and parameters on both models
([run](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48268849843)):

| model | passed | mean latency | p95 latency | cost / answer |
|---|---|---|---|---|
| Claude Haiku 5.5 (in the chat) | 32 / 32 | 1.1 s | 1.5 s | $0.0001 |
| Claude Sonnet 5.5 | 32 / 32 | 1.4 s | 2.2 s | $0.0025 |

Same quality on this set, Haiku is faster and ~20× cheaper per answer.

Every model call is traced in Langfuse, split by environment (`local`, `ci`, `prod`), with cost
and latency; chat traces carry no message text:

![Langfuse traces: environments local, ci and prod; cost and latency per call; empty input and output](docs/assets/langfuse-traces.jpg)

## Trade-offs

- **No fallback model.** When the budget is spent the chat pauses. A wrong answer about a candidate
  is worse than an honest pause, and it is one state less to build and test.
- **No RAG.** The CV is ~4k tokens and fits the prompt with prompt caching; retrieval would add
  moving parts without better answers.
- **Cloudflare Workers, not AWS.** The free plan does not expire and over-limit means an error,
  not a bill.
- **`wrangler.jsonc`, not Terraform.** Three or four resources on one platform.
- **Static pipeline graph, not 3D.** Deterministic data, testable by screenshot, small bundle.

## Lessons learned

- **The limits that matter live in my own code.** Provider spend limits are a second line: their cost is
  an estimate, and they answer with different errors (HTTP 400 vs 429) that the Worker must
  recognise as "paused", not as a failure.
- **A flaky eval is often the checker.** A "wrong language" failure was a detector counting Latin
  letters in database names inside a Russian answer; fixed with a test, then re-checked on 96 real
  answers.
- **Model parameters are not portable.** Sonnet 5.5 rejects the `thinking` setting Haiku accepts;
  the comparison caught it before production would.
- **Streaming UI needs intent, not pixels.** "Follow the answer" became a flag set by the reader's
  scroll, not a distance-to-bottom threshold.
- **Workers runtime is not a normal OTel host.** Built-in export does not ship custom spans, so the
  Worker posts OTLP/HTTP JSON itself, after the response, in `ctx.waitUntil()`.

Decisions: [ADR 0001 — observability](docs/adr/0001-observability.md).

## Run it

```bash
uv run pytest --cache-clear          # hook tests
uv run pre-commit run --all-files    # all local checks
cd site && npm ci && npm run dev     # the site
npm run build && npm run pdf && npm run e2e
```

The CV is public on purpose and has no contact data beyond LinkedIn and GitHub. Chat messages are
stored for 30 days to prevent abuse; the visitor can delete them, and traces never contain them.
