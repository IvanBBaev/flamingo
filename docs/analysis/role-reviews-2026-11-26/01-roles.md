# 01 — Which roles must review this idea, and why

> Part of the [role reviews of 2026-11-26](README.md). Input: [00-baseline.md](00-baseline.md).

## 1. How the roles were chosen

A role earns a seat when **(a)** the proposal makes a claim that only that discipline can
verify, and **(b)** getting that claim wrong would waste the build or sink the launch. Roles
that would only restate another role's findings were merged. The claims the proposal makes,
and who can check each:

| Claim the proposal makes | Where | Who can verify it |
|---|---|---|
| Expert paging on a llama.cpp fork reaches 15 tok/s or more within an 8 GB budget on Apple Silicon, as a small patch | baseline §4, component 1, Phase 0 | Inference Systems Engineer |
| Expert usage is concentrated and predictable enough that hot-set profiles, lookahead and later a trained prerouter pay off; suitable open MoE models exist | baseline §4, component 2 | ML Research Engineer |
| A TypeScript control plane over a native engine, shipped as one binary, is the right structure, and it can be built by parallel autonomous sessions | baseline §4, component 3; §5 | Software Architect |
| Output parity with unmodified llama.cpp and a reproducible public benchmark can be gated | baseline §4, component 4 | QA / Benchmark Engineer |
| A local model server that downloads and parses third-party model files is safe; the licences and the name are usable | baseline §4 | Security & Licensing Engineer |
| One signed binary through Homebrew, a fork kept in step with a fast-moving upstream, CI on Apple hardware | baseline §4, component 3 | Release / Platform Engineer |
| A segment exists that wants "a model larger than RAM at interactive speed", and "memory budget" is the right promise | baseline §4, positioning | Product Manager |
| One maintainer can win attention against a 53k-star incumbent and four other entrants | baseline §2–§3 | OSS Growth / DevRel Strategist |
| The whole thing is worth doing rather than something else | all of it | Red Team (independent due diligence) |

## 2. The nine roles

| # | Role | Prefix | File | Primary question |
|---|---|---|---|---|
| 1 | Senior Inference Systems Engineer | `INF` | `02-inference-systems.md` | Does the physics allow the promised speed inside the budget, and can it live as a maintainable patch on llama.cpp? |
| 2 | Senior ML Research Engineer | `MLR` | `03-ml-research.md` | Is expert usage predictable enough to learn placement, and which models make the product worth having? |
| 3 | Senior Software Architect | `ARC` | `04-architect.md` | What structure lets a native engine and a TypeScript control plane ship as one product and be built in parallel? |
| 4 | Senior QA / Benchmark Engineer | `QA` | `05-qa-benchmark.md` | How do we prove the output is unchanged and the speed claims are true, on every change? |
| 5 | Senior Security & Licensing Engineer | `SEC` | `06-security-licensing.md` | What can hurt users or the project: the local API, model files, licences, the name? |
| 6 | Senior Release / Platform Engineer | `REL` | `07-release-platform.md` | Can it be built, signed, installed, updated and kept in step with upstream without heroics? |
| 7 | Senior Product Manager | `PRD` | `08-product.md` | Who needs this, against which alternative, and what is the smallest product that proves it? |
| 8 | Senior OSS Growth / DevRel Strategist | `GTM` | `09-oss-growth.md` | How does a late, solo entrant earn attention and reputation here, and is a new product the best vehicle? |
| 9 | Red Team — independent due diligence | `RED` | `10-red-team.md` | What is the strongest case that this should not be built, or should be something else? |

## 3. Roles considered and not seated

| Role | Why not |
|---|---|
| GPU kernel / shader engineer | The proposal reuses llama.cpp's Metal backend; kernel work is out of scope. Role 1 covers the boundary. |
| Developer-experience / API designer | CLI and API shape are split between roles 3 and 7. |
| Performance engineer (separate) | Merged into role 1 (engine) and role 4 (measurement). |
| Technical writer | Docs are judged as a launch asset by role 8 and as a release requirement by role 6. |
| Legal counsel | Licence compatibility and the name check are mechanical at this stage; role 5 covers them and flags what needs a lawyer. |
| Finance / pricing | The assumed goal is reputation, not revenue. Role 7 says whether that assumption should change. |
| Frontend / UX designer | No GUI is proposed for the MVP. Role 7 says whether one is needed. |

## 4. Method and report contract

Each role runs as an independent senior reviewer with the same baseline, a lens-specific
brief and an identical report contract. Reviewers do their own verification: the baseline is
a starting point, not evidence. Each report has these sections, in this order:

1. **Verdict** — `GO`, `CONDITIONAL GO` (with the conditions) or `NO-GO`; a 0–10 score for
   how sound the idea is through this lens; five sentences at most.
2. **What is strong** — with evidence.
3. **Findings** — a table `ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict`.
   IDs use the role prefix (`INF-1`, `INF-2`, …). `Verdict` is `CONFIRMED` (a source URL, a
   `file:line` or a command and its output is given) or `PLAUSIBLE` (reasoned, not verified).
4. **Facts checked** — a table `Claim | Check | Result` for every baseline fact the reviewer
   re-verified or refuted.
5. **Changes to the proposal** — concrete edits to baseline §4.
6. **MVP feature candidates** — a table
   `ID | Feature | User value | Effort | Risk | Priority`, at most ten rows. `Priority` is
   `Must`, `Should` or `Could`.
7. **Questions** — for the owner, and for other roles (these feed the joint session).

Severity scale (this is an idea review, so severities attach to decisions, not defects):

- **P0** — invalidates the idea, or must be resolved before any product code is written.
- **P1** — must be handled in the MVP design.
- **P2** — after the MVP.
- **P3** — nice to have.

Effort unit: **Opus 5.5 hours** — wall-clock hours of one autonomous Claude Code session on
Opus 5.5 finishing the item to a gate standard (code, tests, docs, green checks, commit).
`S` up to 4 h, `M` 4–16 h, `L` 16–40 h, `XL` more than 40 h.

After the individual reviews, the roles meet in a joint session
([11-joint-session.md](11-joint-session.md)): each reviewer reads the others' verdicts and
answers the contested points. The coordinator then consolidates everything in
[12-synthesis.md](12-synthesis.md).
