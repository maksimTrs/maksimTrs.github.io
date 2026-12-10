# Model comparison — Haiku 5.5 vs Sonnet 5.5

The same eval set, system prompt, request parameters and judge on both models, in one run
(`.github/workflows/compare-models.yml`, on a label). Config: [`evals/compare.yaml`](../../evals/compare.yaml).

| | |
|---|---|
| Date | 2026-12-09 |
| Code | [PR #58](https://github.com/maksimTrs/maksimTrs.github.io/pull/58), head `81b3c5a` |
| Run | [48268849843](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48268849843) — GitHub deletes runs after 90 days; this file keeps the result |
| Set | the 32 cases of the gate at that time |

| model | passed | mean latency | p95 latency | cost / answer | chat | judge | run |
|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 | 32 / 32 | 1.1 s | 1.5 s | $0.0001 | $0.0040 | $0.0322 | $0.0362 |
| Claude Sonnet 5.5 | 32 / 32 | 1.4 s | 2.2 s | $0.0025 | $0.0788 | $0.0370 | $0.1158 |
| **total** | | | | | | | **$0.1520** |

Same quality on this set; Haiku is faster and about 20× cheaper per answer, so the chat runs on
Haiku. Sonnet 5.5 rejects `thinking: disabled`, which Haiku accepts — it gets `between_tools`.
