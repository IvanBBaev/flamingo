# 12 — Coordinator synthesis

> Part of the [role reviews](README.md). Consolidates the nine reports
> ([02](02-inference-systems.md) … [10](10-red-team.md)) and the
> [joint session](11-joint-session.md). What to build next is in
> [../improvement-analysis.md](../improvement-analysis.md).

## 1. Verdict

**v1 is NO-GO.** Four reviewers voted NO-GO on v1 and five voted CONDITIONAL GO, mostly on
the condition that v1 be re-scoped. Mean score 3.9 / 10.

1. The engine at the heart of v1 is already being built upstream:
   - llama.cpp merged an MoE expert cache on 2026-10-07 and iterated on it at least ten times.
   - The RFC author opened a disk-backed host tier (#33248) on 2026-11-28, at a maintainer's request.
   - Four projects already pass the v1 Phase 0 bar of ≥ 15 tok/s at ≤ 8 GB.
2. A fork would compete with its own base. It would cost 2–12 Opus hours a week to rebase. It
   would carry the security debt of a fast-moving C++ codebase, and it is in a language that
   is not the owner's strength.
3. The narrow gap that remains is not engine speed. It is trustworthy, comparable measurement
   ("tok/s at X GB" has no shared definition today) and an honest plan for a given Mac, with
   a tested coding-agent path on top.
4. **Concept v2 is CONDITIONAL GO, unanimously (9/9, mean 5.7 / 10).** v2 is a TypeScript
   tool with no engine code: a neutral `bench`, a `plan` derived from measured rows, and a
   supervised, secured `run` / `connect` over stock `llama-server`.
5. Its conditions are three gates before any product code ships:
   - **K1:** a stock engine passes the engine gate, so there is no engine work.
   - **K2:** paged 35B beats the best dense model in the same budget on coding.
   - **K3:** maintainers and outside users engage with the method.

## 2. Facts the coordinator verified

| Claim | Check | Result |
|---|---|---|
| A disk tier is being upstreamed | `gh pr view 33248 -R ggml-org/llama.cpp` | DRAFT, OPEN, MERGEABLE. Opened 2026-11-28 by the RFC author; +605/−31, 16 files, none under `ggml/`. Discloses AI use. |
| #33248 speed near 8 GB | PR body (M3 Pro 36 GB, Qwen3-30B-A3B Q6_K, `-ub 4`) | 18.39 t/s at 10.10 GiB RSS; 11.18 at 6.11 GiB. Full device cache 23.07 vs no cache 42.37, so about 45% fixed overhead. Slower than #23440 "presumably due to the synchronization overhead". |
| Free disk on the owner's Mac | `df -h` on 2026-11-28 | 52 GiB free (baseline said about 84 GB) |
| Memory state of the owner's Mac | `vm.swapusage`, `memory_pressure` (REL-2, ARC-5) | 13–17 GB of swap in use at review time; the machine is already under pressure without any model loaded |

All other facts are reviewers' own, with `CONFIRMED` / `PLAUSIBLE` marks in their reports.

## 3. Merged findings

Findings that two or more roles raised independently, merged under one ID. Source IDs point
to the reports.

| ID | Sev | Finding | Sources |
|---|---|---|---|
| S-1 | P0 | The expert pager is being commoditised upstream: merged #29887 plus follow-ups, #23440, and #33248. Ollama / LM Studio inherit it. A fork competes with its own base. | INF-1, MLR-2, ARC-1, REL-1, RED-1, GTM-2 |
| S-2 | P0 | The product shape already ships without a fork. BigMoeOnEdge (`--auto` planner, server, 22.4 tok/s on 16 GB) and AiiStream (the v1 headline, 17 stars). Strata is a 48k-star multi-platform incumbent, not a one-model Mac engine. | RED-2, PRD-1, PRD-2, GTM-1 |
| S-3 | P0 | The Phase 0 gate is already passed by others, so it cannot fail for the right reason. Pass rows include RFC 15.7 @ 7.8 GiB, #23440 25.9 @ 7.1 GiB, colibrì dev Metal 16.4–17.3, and Edge0 `actual` 15.9–16.1 @ 3.26 GiB on M5. It is also undefined: no model, prompt, cache state or metric. | RED-4, QA-4, ARC-3, INF-12 (retracted) |
| S-4 | P0 | "X GB" has no definition. The four sources use four metrics, macOS cannot enforce a budget, and the page cache hides miss cost on large-RAM machines. | QA-2, QA-3, INF-4, ARC-5 |
| S-5 | P0 | "Identical output" is undefined, and Metal MoE determinism cannot be assumed. Logits differ across batch sizes, and pagers shrink ubatches. | QA-1, ARC-10, INF (joint) |
| S-6 | P0 | The quality case is unshown. The real rival of paged Q4 is the same MoE at a lower resident quant (IQ3_XXS 13.2 GB) or the best dense model in the budget. | MLR-3, PRD-4 |
| S-7 | P0 | "30–125B at ≥ 15 tok/s in 8 GB" is physically impossible at the top end: it needs ≥ 7.5 GB/s from SSD, and the M5 gives about 6.3. Prefill at 4K–32K is the unsolved problem. | INF-2, INF (joint) |
| S-8 | P0 | The prerouter is not exact (K 8 → 4, recovery LoRA), so it cannot ship under "output unchanged". Static profiles do not transfer (74% → 17% on holdout) and leak language/topic. | MLR-1, MLR-9, SEC-9, RED |
| S-9 | P0 | No licence/reuse policy, while parallel sessions work next to Apache-2.0 competitor source. | SEC-1 |
| S-10 | P0 | A memory knob is a mechanism, not an outcome; three competitors already expose one. The promise must be an outcome for a named user. | PRD-3, GTM |
| S-11 | P0 | The TS control plane as specified duplicates most of `llama-server`. The value left is the secure listener, the plan and the supervisor. | ARC-2, RED |
| S-12 | P1 | `llama-server` is unsafe by default: no API key, and CORS reflects the caller's origin with credentials. Our process must own the only listener. | SEC-2, SEC-3, ARC (joint) |
| S-13 | P1 | Distribution: homebrew-core is closed to a bundled ggml; a signed engine bottle means our own native build. A pure-JS tap formula over brew `llama.cpp` needs no signing of ours. | REL-4, REL-5, SEC-F5, ARC |
| S-14 | P1 | Hosted runners cannot gate Metal; a self-hosted runner on a public repo executes fork PRs. Perf runs must be local, serial and locked. | REL-7, QA-7 |
| S-15 | P1 | Parallel sessions help less than assumed: the critical path is serial measurement on one Mac. Parallelism pays only after contracts are frozen. | ARC-9, QA, RED |
| S-16 | P1 | Name collision: `flamingo` is taken on npm/PyPI and clashes with an ML model family. | SEC-11, GTM-12 |
| S-17 | P1 | Upstream policy (no autonomous-agent PRs, `Assisted-by:`, one open PR for newcomers) conflicts with the owner's no-attribution rule. | ARC-6, SEC, REL |
| S-18 | P1 | Vehicle choice: v1 has the worst reputation per hour of the five vehicles. Expected outcome is under 1.5k stars; a neutral bench is the better vehicle. | GTM-3, RED |

## 4. Corrections to the baseline

[00-baseline.md](00-baseline.md) is kept as it was given to the reviewers. These corrections
apply from now on:

| Baseline says | Correct as of 2026-11-28 | Source |
|---|---|---|
| §3: the llama.cpp RFC is "not merged when read"; the patch is small | The MoE cache is merged (#29887, 2026-10-07, +761) with ≥ 10 follow-ups. The Metal PoC became #23440, which is conflicting and was declined as Metal-only. The generic disk tier is #33248, draft, by the RFC author. | INF-1, ARC-1, REL-1, coordinator |
| §3: the RFC numbers 38.1 / 27.5 / 22.1 / 12 | Superseded: 41.9 / 30.0 / 25.9 / 15.7. The 16-slot row of 15.7 tok/s at about 7.8 GiB was omitted from the baseline. | RED-4, QA-4 |
| §3: Strata is "an engine specialised for one model, Apple Silicon" | A desktop app for Windows / Linux / macOS, with four model families, OpenAI and Anthropic APIs, `connect` and plan; 48k stars | PRD-2, GTM-1 |
| §3: list of others is complete | Missing: BigMoeOnEdge (1,151 stars, 22.4 tok/s on 16 GB, stock llama.cpp), AiiStream (v1 headline, 17 stars), colibrì dev Metal (16.4–17.3 tok/s on an M5 Air 16 GB). Edge0 publishes M5 `actual` rows (15.9–16.1 tok/s at 3.26 GiB). | RED-2, RED-3, PRD-1, QA, INF |
| §5: about 84 GB free disk | 52 GiB free; 13–17 GB of swap in use | coordinator, REL-2 |
| §4: target 30–125B in 8 GB | 125B in 8 GB at 15 tok/s is physically impossible; the realistic class is 30–35B-A3B | INF-2 |
| §4: one signed binary through Homebrew, no Python | Feasible only as a tap formula; a single compiled binary was rejected over runtime patching | REL, SEC |

## 5. Owner decisions

None of these blocks Phase 0 except D4.

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| D1 | Goal: open-source reputation or commercial product | Reputation. A neutral bench has no revenue path, but it has the best reputation per hour (GTM). | Positioning, launch |
| D2 | Accept that the product contains no C++ / no fork | Yes. Engine work goes upstream, written by the owner. | Architecture |
| D3 | Product name | A descriptive name after a collision check. `memfit` is the first choice and `spillbench` the fallback (GTM, SEC). | Tap, packages, launch |
| D4 | Go-ahead for Phase 0 downloads and machine time | About 41 GB of model files in two passes, and about 30–40 h of serial machine time with other heavy work paused | **Phase 0** |
| D5 | A real 16 GB Mac (borrow or buy) | Borrow one before any public "16 GB" claim. Until then, rows are "simulated on 24 GB". | Public 16 GB claim |
| D6 | Apple Developer membership ($99/yr) | Not needed; notarisation is Could | Only a direct-download binary |
| D7 | Upstream attribution: `Assisted-by:` vs the no-attribution rule | Write upstream PRs without assistance, or accept that the rule covers only own repos (SEC, REL) | Any upstream PR |
| D8 | Freeing machine resources for measurement (swap at 13–17 GB) | Close heavy apps during `bench --enforced`; the pre-flight marks such runs INVALID otherwise | Phase 0 quality |

## 6. What follows

1. [../improvement-analysis.md](../improvement-analysis.md): what to change in the proposal
   and how. This is concept v2 in full, with the gates.
2. [../mvp-features.md](../mvp-features.md): the 20 MVP features, merged from all roles'
   candidates.
3. [../../architecture/](../../architecture/): overview, engine contract, ADRs.
4. [../ROADMAP.md](../ROADMAP.md): stories sized for parallel Opus 5.5 sessions, with
   Phase 0 serial first.
