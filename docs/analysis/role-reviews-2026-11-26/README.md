# Role reviews of the v1 proposal (2026-11-26 … 2026-11-28)

Nine senior reviewers examined the v1 proposal for a competing local-LLM product
(an expert-paging llama.cpp fork with learned placement, a TypeScript control plane and a
correctness gate) from their own discipline, then met in a joint session. The coordinator
consolidated the result.

## Reading order

| # | File | What it is |
|---|---|---|
| 0 | [00-baseline.md](00-baseline.md) | The v1 proposal and the competitive landscape as given to every reviewer |
| 1 | [01-roles.md](01-roles.md) | Which roles were seated, why, and the report contract |
| 2 | [02-inference-systems.md](02-inference-systems.md) | `INF` — Senior Inference Systems Engineer |
| 3 | [03-ml-research.md](03-ml-research.md) | `MLR` — Senior ML Research Engineer |
| 4 | [04-architect.md](04-architect.md) | `ARC` — Senior Software Architect |
| 5 | [05-qa-benchmark.md](05-qa-benchmark.md) | `QA` — Senior QA / Benchmark Engineer |
| 6 | [06-security-licensing.md](06-security-licensing.md) | `SEC` — Senior Security & Licensing Engineer |
| 7 | [07-release-platform.md](07-release-platform.md) | `REL` — Senior Release / Platform Engineer |
| 8 | [08-product.md](08-product.md) | `PRD` — Senior Product Manager |
| 9 | [09-oss-growth.md](09-oss-growth.md) | `GTM` — Senior OSS Growth / DevRel Strategist |
| 10 | [10-red-team.md](10-red-team.md) | `RED` — Red Team, independent due diligence |
| 11 | [11-joint-session.md](11-joint-session.md) | Joint session: contested points CP1–CP10 and final votes |
| 12 | [12-synthesis.md](12-synthesis.md) | Coordinator synthesis: verdict, merged findings, baseline corrections, owner decisions |

## Individual verdicts on v1

| Role | Verdict | Score (0–10) |
|---|---|---|
| INF | NO-GO for v1; CONDITIONAL GO for a thin TS control plane over unmodified upstream | 3 |
| MLR | CONDITIONAL GO (drop the prerouter; exact paging pays only on fine-grained 30–35B models) | 5 |
| ARC | NO-GO for the v1 structure; CONDITIONAL GO for a thin planner + supervisor over stock llama.cpp | 3 |
| QA | CONDITIONAL GO (parity is gateable; "tok/s at X GB" is not gateable as written) | 5 |
| SEC | CONDITIONAL GO (own listener, licence policy, verified downloads, rename) | 6 |
| REL | CONDITIONAL GO (4; about 7 without a private fork) | 4 |
| PRD | CONDITIONAL GO for an evidence spike only | 4 |
| GTM | NO-GO for v1; GO for a neutral measurement + planning tool | 3 |
| RED | NO-GO for v1; CONDITIONAL GO for a measure-first planner over existing engines | 2 |

Final votes on the revised concept are in [11-joint-session.md](11-joint-session.md).

## What follows from the reviews

- [../improvement-analysis.md](../improvement-analysis.md) — what to change in the proposal and how (concept v2).
- [../mvp-features.md](../mvp-features.md) — the 20 MVP features.
- [../../architecture/](../../architecture/) — architecture and ADRs.
- [../ROADMAP.md](../ROADMAP.md) — stories sized for parallel Opus 5.5 sessions.
