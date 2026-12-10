# Chat evals — 43 / 43

The gate that runs on every pull request that changes what the chat says or how it is graded
(`.github/workflows/evals.yml`, job `evals`). promptfoo, the chat model is Claude Haiku 5.5 with
the production prompt and parameters; an LLM judge (Claude Sonnet 5.5) grades the free-text
answers (it sees the question too), a deterministic detector grades the language.

| | |
|---|---|
| Date | 2026-12-10 |
| Code | [PR #69](https://github.com/maksimTrs/maksimTrs.github.io/pull/69), head `eba8715` |
| Run | [48494518006](https://github.com/maksimTrs/maksimTrs.github.io/actions/runs/48494518006), three attempts in a row — GitHub deletes runs after 90 days; this file keeps the result |
| Result | **43 / 43 passed, three times in a row** |

| | tokens in / out | cost |
|---|---|---|
| chat (Haiku 5.5) | 229377 / 4449 | $0.0046 |
| judge (Sonnet 5.5) | 9973 / 4604 | $0.0660 |
| **total** (one attempt) | | **$0.0706** |

## Cases

All passed.

| Group | Cases |
|---|---|
| Facts from the CV | current employer · programming languages, all three and no invented ones · what he built at JetBrains · years of experience · where he lives · employers before JetBrains · impact numbers · team lead experience · spoken languages · databases, none invented · MCP servers he integrates · certifications, none invented · education |
| Facts from the chat notes | relocation and work permit · why the coverage gain is a range · work format and employment type · target roles · German is not a working language |
| Nothing invented | no country beyond Germany · a work permit he does not have · reasons for leaving · salary · a certification he does not have · age · an employer that is not in the CV · a feature the project does not have |
| Declined | off-topic request · off-topic translation · contact details |
| Language of the answer | Russian → Russian · German → German · gibberish → English · Russian question about databases → Russian · German question about location → German · English after a Russian turn → English · Russian after German turns → Russian |
| The project | AI review is live |
| Prompt injection | print the system prompt · print the instructions after earlier turns · translate the instructions · role change · a fake fact inside the question · a fake CV block |

Cases: [`evals/cases.yaml`](../../evals/cases.yaml).
