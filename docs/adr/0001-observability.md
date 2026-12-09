# ADR 0001 — Observability: OpenTelemetry to Langfuse, no message text

- **Status:** accepted
- **Date:** 2026-12-08

## Context

Model calls happen in three places: Claude Code on the developer machine, evals and AI review in
GitHub Actions, and the chat Worker in production. Each needs tokens, cost and latency per call,
and they must be comparable in one place. The chat is public, so production traces must not keep
what visitors write. The project runs on free tiers.

## Decision

- **Langfuse Cloud** (Hobby) is the single trace backend.
- **OpenTelemetry is the only interface.** Local and CI runs send OTLP to an **OTel Collector**
  (Docker locally, a `docker run` step in CI). The Collector labels each span with
  `langfuse.environment` = `local` | `ci`, removes account identity attributes, and corrects the
  input token count Claude Code reports (it includes cached tokens, which Langfuse would price as
  plain input).
- **The Worker sends OTLP/HTTP JSON directly** to Langfuse with `fetch` inside
  `ctx.waitUntil()`, after the response is streamed, with `langfuse.environment = prod`. The
  Workers built-in OTel export does not carry custom spans, and a Collector is not reachable from
  Workers.
- **Production spans carry no message text**: model, tokens, cost, latency and outcome
  (`ok` / `limit` / `error`) only. AI Gateway logs are sent with payload logging off.

## Alternatives

- **LangSmith** (as a second or the only backend): fewer traces and shorter retention on the free
  plan; a second backend doubles keys, exporters and tests without serving any stage.
- **Vendor SDKs** in the Worker and the evals: ties code to one vendor; OTLP keeps a backend change
  to one exporter in the Collector and one URL in the Worker.
- **Self-hosted Langfuse**: needs Postgres, ClickHouse, Redis and S3-compatible storage — more
  infrastructure than the site itself. Kept as an option only if offline traces are ever needed.

## Consequences

- One dashboard filters local / CI / prod; cost is computed by Langfuse from token usage.
- The Worker owns a small OTLP encoder and its tests instead of an SDK.
- Debugging a bad production answer cannot rely on traces; it relies on the evals and on the
  conversation the visitor can see and delete.
- Trace retention follows the free plan (about 30 days).
