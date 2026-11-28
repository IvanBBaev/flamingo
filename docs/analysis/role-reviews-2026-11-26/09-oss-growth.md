# 09 — Senior OSS Growth / DevRel Strategist (GTM)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Assumptions: the owner's goal is open-source reputation, not revenue; the owner's weekly time is
unknown; nothing is published without the owner's explicit approval. Every number below was read on
2026-11-26 through read-only `gh api` calls, the HN Algolia API, public READMEs and the existing
colibrì clone. Nothing was built, run or benchmarked. `F<n>` points to a row in section 4.

## 1. Verdict

**NO-GO for proposal v1 as a reputation vehicle — build something different. Score: 3/10.**

v1 would be about the thirteenth public engine in this niche, not the fifth, and the two projects
with real traction (colibrì, 53.5k stars; Strata, 48.3k stars in 63 days) are not the kind of thing
v1 is. Its differentiator, expert paging on llama.cpp, is being built upstream now: an expert cache
was merged in October–November 2026 and the maintainer has said in public that the SSD tier is what
they want next. The nearest comparables to v1 (a Mac-only SSD streamer with a 240-point Show HN, and
a llama.cpp-based SSD streamer with a desktop app) stand at 678 and 1,309 stars. The condition for a
GO is a change of vehicle: drop the engine fork and build the neutral, reproducible "tok/s at X GB"
measurement and planning tool in TypeScript, with upstream bug reports as its by-product. Even that
has a low base rate (existing benchmark and planner repos have 0–93 stars), so it is worth doing
only if "hundreds to low thousands of stars, and being the source the engines quote" is an
acceptable result; if the bar is tens of thousands of stars, the whole space is a NO-GO.

## 2. What is strong

- **"Do not write a new engine" is right, and for a stronger reason than stated.** colibrì cost its
  author 3,666 commits and 728 pull requests in five months (F2). No solo late entrant can match that.
- **"tok/s at X GB" is the right unit and nobody owns it.** Every engine reports under its own
  conditions: Strata by "arena" size, Edge0 under a cgroup limit, slotstream by "budget", the
  llama.cpp RFC by wired memory (F6, F7, F13). The comparison a reader wants does not exist (F14).
- **The correctness gate matches what this audience respects.** colibrì gates every PR on a
  token-exact oracle (its `CONTRIBUTING.md`, lines 5–40); a tester on llama.cpp PR #31469 measured
  the patch slower than master (20.24 to 14.00 tok/s) and it was closed. Numbers with proof travel.
- **The TypeScript control plane fits both the owner and a visible gap.** The baseline lists a
  Python runtime dependency and an open packaging request at colibrì; slotstream and Strata both
  ship a `launch <agent>` command, which shows the bridge to developer tooling is used.
- **The risk "commoditisation if llama.cpp merges paging" was named correctly.** It is under way (F9).
- **Phase 0 has a kill criterion.** That habit is worth keeping; the criterion itself must change (§5).

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| GTM-1 | P0 | Baseline §3 is wrong in a way that changes the decision. v1 would be about the thirteenth public engine; Strata is a second incumbent with 48k stars, not a single-model Mac engine. | F6, F7, F8 | Rewrite §3 before any go/no-go. Use Strata, ds4, slotstream and inferssd as the comparison set for any Mac claim. | S | CONFIRMED |
| GTM-2 | P0 | The differentiator is being absorbed upstream. llama.cpp has a merged expert cache and a maintainer who wants the SSD tier; a fork would track about 30 cache PRs per six weeks and lose its reason to exist when the tier lands. | F9 | Do not make "expert paging on a llama.cpp fork" the product. Take the cache as given and build above it. | S | CONFIRMED (state); PLAUSIBLE (1–3 month window) |
| GTM-3 | P0 | v1 has the worst reputation-per-hour of the five vehicles: XL effort in C++ plus permanent maintenance, against comparables at 678 and 1,309 stars. | F8, §3.3 | Change the vehicle. If v1 is built anyway, record "under 1.5k stars" as the expected case. | S | CONFIRMED (base rates); PLAUSIBLE (projection) |
| GTM-4 | P1 | "A public benchmark doubles as marketing" (§4.4) cancels its own value. Every engine has such a benchmark and none is treated as neutral. An arbiter cannot also be a contestant. | F6, F14 | Choose one role. Recommended: arbiter. | S | PLAUSIBLE |
| GTM-5 | P1 | The hook "tell it how much memory you give it" is not ownable; at least five projects already expose a memory budget or an auto-fit mode. | F13 | The hook must be a measured comparison nobody else can publish (§3.4), not a flag. | S | CONFIRMED |
| GTM-6 | P1 | colibrì's rise was one Show HN hit after about 50 failed ones: a feat told as a personal story in a model-release week. It was not a product launch and cannot be planned. v1's own feat (125B on a small Mac) has already been told by slotstream and Strata. | F3, F4, F6, F8 | Do not model expected attention on colibrì. Plan for the slotstream outcome. | — | CONFIRMED (facts); PLAUSIBLE (reading) |
| GTM-7 | P1 | Upstream llama.cpp is not a cheap reputation path for this owner: three paging PRs closed, strict AI-usage rules, and a maintainer who does not want MacBook-only testing. | F10 | Take part as a tester and a source of Apple Silicon numbers on #23440 and the coming disk-tier proposal; every post written by the owner in person. No pager PR. | M | CONFIRMED |
| GTM-8 | P1 | Vehicle (c) rests on a stale premise: colibrì has had a Metal backend since July and ships macOS Metal archives. Landing work is easy (84% of PRs merge) but credit is thin. | F2, F12 | No dedicated colibrì track. File the reproducible Mac results and bugs that the measurement tool surfaces. | S each | CONFIRMED (facts); PLAUSIBLE (credit) |
| GTM-9 | P1 | A benchmark or planner repository by itself gets no attention: four attempts, 0–93 stars. They are write-ups from one machine with no harness, no defined unit and no way to add a row. | F14 | Build the measurement as a tool with a result format and a submission path, not as a document. | L | CONFIRMED (state); PLAUSIBLE (diagnosis) |
| GTM-10 | P1 | "X GB" has no common definition, and macOS has no cgroups to enforce one. Whoever defines and enforces the unit owns the comparison; if it cannot be enforced on a Mac, the recommended vehicle fails too. | F6, F7; slotstream README lines 73–75, 169–170 | Make this the Phase 0 question (§5). | M | PLAUSIBLE |
| GTM-11 | P1 | One MacBook with 24 GB and 84 GB of free disk cannot carry a credible leaderboard or engine claim: the headline model is 105 GB at 4-bit (slotstream asks for 110 GB free) and the largest audiences are on NVIDIA. | slotstream README lines 7, 26–28; F6, F7; baseline §5 | Community-submitted rows from day one; the owner's machine is the reference for one class only; free 150 GB or add an external NVMe before launch. | M | CONFIRMED (sizes); PLAUSIBLE (effect) |
| GTM-12 | P1 | The working name collides with a known ML model family, and a bird name after "colibrì" reads as a clone. | F15; picchio 11 stars, qwen-fieldfare 2 stars (F8) | Rename with a descriptive name (§3.5). | S | CONFIRMED |
| GTM-13 | P1 | Success costs more than a solo maintainer of an engine can pay: Strata has 1,619 open issues at day 63; colibrì receives 500–600 PRs a month. Engine bugs are per-hardware and cannot be reproduced on one laptop. | F1, F2, F6 | Put the scaffolding of §3.7 in place before launch; prefer a product whose inbound work a machine can validate. | M | CONFIRMED |
| GTM-14 | P2 | Hacker News is a lottery and not the only route: colibrì's post had no comment for 12.7 hours; slotstream scored 3, then 240; Edge0 2, then 358; Strata 5 and still reached 48k stars. | F3, F7, F8 | Do not build the launch around one HN post (§3.4). | S | CONFIRMED |
| GTM-15 | P2 | Attention arrives in waves that follow open-weights MoE releases: GLM-5.2 in July; Qwen3.8-Flash-Next on 2026-08-26, then slotstream, Edge0, Strata and colibrì's second surge. | F4, F8 | Publish within 72 hours of a major release. A measurement tool gains from every release; an engine has to port to each. | S | CONFIRMED (dates); PLAUSIBLE (cause) |
| GTM-16 | P3 | The TypeScript control plane is the one part of v1 that survives every finding above. | §2 | Keep it; it becomes the product. | — | PLAUSIBLE |

### 3.1 How colibrì got here (question 1)

The repository was created on 2026-07-01 and sat unnoticed for eight days; its first fork is dated
2026-07-06. On 2026-07-09 at 08:05Z the author posted "Show HN: Getting GLM 5.2 running on my slow
computer". The first comment came at 20:49Z, the peak was 21–23Z, the thread ended at 937 points and
240 comments, and the author answered 22 times (F3). The 12.7-hour silence is consistent with HN's
second-chance resurfacing; that is an inference (PLAUSIBLE).

The hook had four parts, all in the post text: an absurd ratio (a 744B model on a 25 GB laptop), an
honest number (0.1 tok/s, stated up front), a small artefact ("single C file, ~1,300 lines", "no
BLAS, no Python at runtime, no GPU") and a personal voice ("I just wanted it to work at all costs,
even slowly"). The top comment was "This is the hacker spirit". It was not a product pitch.

Press followed HN within a day (Gigazine, 2026-07-10), then guides and translations in at least six
languages, a FreeBSD port and a Gentoo ebuild (search results, not opened one by one). Star curve:
about 4,600 on 07-12, about 11,500 mid-July (search snippet), more than 28,000 by 09-13, 53,547 on
11-26. Forks per day show three waves: about 180 during the HN week, 16 through August, 71 from
09-08 (two weeks after the Qwen3.8-Flash-Next release), and 55 in November (F4).

Two things matter for a late entrant. First, the author has 123 public repositories and about 50
Show HN posts between October 2025 and November 2026; all but this one scored 1–55 points, and their
follow-ups after the hit scored 1–48 (F3). The hit was one draw out of fifty by a persistent
publisher. Second, the growth looks organic on every signal that could be checked; the one direct
check, inspecting stargazer accounts, was not possible (F5).

### 3.2 The rest of the field (question 2)

| Project | Created | Stars | What carried it | Lesson |
|---|---|---|---|---|
| antirez/ds4 | 2026-05-06 | 24,460 | Famous author; HN 499 points | Reputation existed before the repo |
| JustVugg/colibri | 2026-07-01 | 53,547 | One HN feat, then model-release waves | Feat and story, not product |
| carloslfu/slotstream | 2026-08-28 | 678 | Show HN 240 points (second try) | Mac-only ceiling, with a good launch |
| Edge0-AI/Edge0 | 2026-09-08 | 12,313 | Company, own models, paper; HN 358 points | Funded, and ships new models |
| Niko1221/Strata | 2026-09-24 | 48,309 | Installers for Windows gaming PCs; Hackaday 10-04; HN only 5 points | Consumer product, mass hardware |
| wici-ai/inferssd | 2026-10-22 | 1,309 | Company, desktop app, built on llama.cpp; HN 1 point | v1's architecture, done by a team |
| Tail (runNburn, graviton, picchio, MoE-Direct, others) | Jul–Nov | 0–60 | Nothing | The default outcome |

Strata's fork curve peaked at about 167 forks a day on 10-05 to 10-11, right after the Hackaday
piece; its first launch channel was not identified (F16). The llama.cpp RFC got 7 upvotes and the
mlx-lm feature request 32 comments: upstream discussions earn respect inside a tracker, not public
attention. A new entrant is noticed only with one of three things: an existing name (ds4), a feat
nobody has shown (colibrì, Edge0-145B), or a consumer product on mass hardware (Strata). v1 has none:
the owner is unknown in this field, the feat has been shown, and the target hardware is a Mac subset.

### 3.3 Vehicles ranked by reputation per hour (question 3)

| Rank | Vehicle | Hours to a public result | Evidence of attention | Durability | Fit with the owner |
|---|---|---|---|---|---|
| 1 | (d) neutral benchmark + (e) planner, as one tool | L for a first table on one Mac | Weak when done as notes (0–93 stars, F14); no tool-shaped attempt found | High: gains from each new engine and model | TypeScript CLI, static site, Homebrew: home ground |
| 3 | (c) colibrì Apple Silicon work | M per PR | Merges are likely (84%); the path already exists (F12) | Low | C and Metal kernels: not home ground |
| 4 | (b) expert paging in llama.cpp | XL including mandatory human review | Three closed PRs; MacBook-only testing unwanted (F10) | High if merged, improbable | C++, and prose that must be hand-written |
| 5 | (a) new engine product (v1) | XL, then permanent | 678 and 1,309 stars for the nearest comparables | Low: ends when upstream ships the disk tier | C++ fork: not home ground |

Rank 2 is left empty on purpose: (d) and (e) alone are each weaker than together. A benchmark with
no personal entry point is a table people glance at; a planner with no measured data is a formula
people distrust (quantprobe: 93 stars). Combined, the planner answers "what is the best engine, file
and flag set for my machine at N GB" from measured rows, and each user's run can become a new row.

The best combination is (d)+(e) as the product, with (b) and (c) as by-products: every anomaly the
harness finds becomes a reproducible report in that engine's tracker. That is the cheapest way to
become known to five maintainer communities at once, and it does not expire when llama.cpp merges
the disk tier; the tier becomes one more row. No vehicle here has a credible path to tens of
thousands of stars for an unknown solo entrant. The realistic prize is being the neutral reference.

### 3.4 Hook, demo, proof, channel order (question 4)

All of this is a plan for the owner's decision; nothing is to be posted without approval.

- **Hook (one sentence):** "Same model, same Mac, same memory cap: every MoE engine in one table,
  and one command to reproduce any row."
- **Demo:** a 30-second terminal recording of one command that runs three engines in turn under a
  12 GB cap and prints the table, plus a results page where each row has a permalink and raw logs.
- **Launch-day proof:** at least 3 engines, 2 models and 3 budgets on the owner's machine; every
  row with commit pins, exact commands, medians of five runs, a correctness column and hashed logs;
  at least five rows reproduced by other people on other Macs; one row that is news (a published
  figure that does not hold under a real cap, or llama.cpp master matching a specialised engine).
  Without a surprising row there is no launch, only a release.
- **Channel order:** (1) the engines' own trackers, as reproducible reports written by the owner,
  two to three weeks before launch, so maintainers have seen the method; (2) a courtesy preview of
  the table to each maintainer; (3) r/LocalLLaMA with the table as an image (PLAUSIBLE: Reddit's
  role could not be verified, F16); (4) Show HN within 72 hours of a major open-weights MoE
  release, titled with the finding and a number, with one retry allowed (slotstream: 3 points,
  then 240); (5) a method write-up on the owner's blog or dev.to. Press follows HN, not the reverse.
- **If v1 is built anyway:** the hook has to be a measured feat, such as "125B on a 24 GB MacBook at
  N tok/s with the IDE and Docker running, output identical to llama.cpp", and launch day needs a
  same-machine comparison with Strata, slotstream and inferssd. Below about 1.3 times the best of
  them at the same real footprint there is nothing to announce (threshold is a judgement call).

### 3.5 Naming (question 5)

Criteria: no collision with an ML term or a known project; free as a GitHub account or organisation,
an npm package and a Homebrew formula and cask; says what the tool does; not a bird; nine characters
or fewer, no hyphen, typeable as a CLI; pronounceable in English. Checks ran on 2026-11-26 with
`gh api users/<name>`, `gh api search/repositories`, `registry.npmjs.org/<name>` and
`formulae.brew.sh/api/{formula,cask}/<name>.json`. Trademarks and domains were not checked.

| Name | GitHub account | Repos with the name (top stars) | npm | Homebrew | Note |
|---|---|---|---|---|---|
| `memfit` | free | 16 (90) | free | free | Clearest; first choice |
| `spillbench` | free | 1 (2) | free | free | Good if the tool stays a benchmark only |
| `tokbudget` | free | 1 (0) | free | free | Reads as API token cost; ambiguous |
| `tightfit` | taken | 15 (1) | free | free | Friendly; says nothing about measuring |
| `moebench` | taken | 5 (1) | free | free | Ties the name to MoE only |
| `jacana`, `spoonbill`, `tinamou` | taken | 21–79 (8–37) | free | free | Only if a bird is insisted on |

Rejected: `flamingo` (F15); `tern`, `kestrel`, `heron`, `wren`, `sparrow`, `merlin`, `avocet`,
`godwit`, `curlew`, `shoebill`, `whimbrel`, `willitrun` (npm taken, several also known projects).

### 3.6 Timing (question 6)

The niche went from one repository to more than twelve in five months. Upstream, llama.cpp went from
a first expert-cache PR to SLRU, LRFU, CPU-share and a tuning script in about five weeks (F9). On
2026-11-14 the maintainer wrote that the SSD level is "one more level of cache" and the right idea,
and the PoC author agreed to return with a proposal. Estimate (PLAUSIBLE): a disk tier in llama.cpp
master within one to three months, with Ollama and LM Studio inheriting it at their next engine bump.
Ollama has an open issue and an open PR; mlx-lm has an open request and one PR closed unmerged; LM
Studio was not checked (F11). Apple Silicon may lag in llama.cpp, since #23440 has been open since
May, but the Mac gap is already filled by slotstream, Strata, Edge0, colibrì's Metal backend and
inferssd. For an engine the attention window is closed. For a neutral measurement it widens with
each new engine, because the question "which one, on my machine" gets harder.

### 3.7 Cost of success (question 7)

To be in place before any public launch, for the recommended tool:

- **Scope statement:** what is measured, what is not; MoE models only; engine bugs are forwarded
  upstream, not triaged here; no model hosting.
- **Supported-hardware policy:** one reference machine owned by the maintainer; every other row is
  community-verified; no promise on hardware the maintainer cannot reproduce.
- **Issue templates, blank issues disabled:** result submission, adapter request, dispute, bug.
  colibrì's `performance_report.yml` (commit, hardware and storage, commands, run count, median) is
  a good model; colibrì leaves `blank_issues_enabled: true`.
- **Contribution rules:** an adapter PR must add a reproducible row; results arrive as files that CI
  validates; an explicit AI-usage policy (llama.cpp's shows where the field is heading).
- **Dispute process:** an engine author can ask for a re-run with recommended flags; outcome is public.
- **Security note:** the tool downloads and executes third-party engines; pin versions and checksums.
- **Time budget, written down:** for example two triage sessions a week, stated in the README.

### 3.8 Positioning against the incumbents (question 8)

Fair, and worth saying so in the method: same machine, same weights or the stated closest
equivalent, the same cap enforced the same way, each engine run with its authors' recommended flags,
cold and warm numbers, medians of at least five runs, versions pinned, raw logs published, losses and
null results published. What backfires: a headline of the form "N times faster than colibrì" (its
maintainer already answers off-design comparisons with "we make no claim to be faster than a path
that keeps everything on the GPU", baseline §2); comparing against an engine's weakest path, such as
colibrì's CPU-only one-step setup on a Mac; single runs; a README table where the author's own tool
wins every row; a bird name. The simplest way to avoid a fight is to not be a contestant.

## 4. Facts checked

| # | Claim | Check | Result |
|---|---|---|---|
| F1 | colibrì: created 2026-07-01; 53,545 stars; 6,481 forks; 151 open issues; 682 issues; 2,318 PRs; Apache-2.0 | `gh api repos/JustVugg/colibri`; `gh api search/issues` with `is:issue`, `is:pr`, `created:` | Correct (53,547 stars). Issues per month Jul–Nov: 249, 151, 111, 88, 83. PRs: 452, 405, 341, 612, 508. |
| F2 | One author with 3,666 commits | `gh api repos/JustVugg/colibri/contributors` | Correct. The next seven have 264, 177, 156, 103, 79, 78, 76. The author opened 728 of 2,318 PRs and 15 of 682 issues; 1,950 PRs merged (84%). |
| F3 | How colibrì launched | HN Algolia `search?query=JustVugg`; <https://news.ycombinator.com/item?id=48842459>; `gh api users/JustVugg` | One Show HN, 2026-07-09 08:05Z, 937 points, 240 comments; first comment 20:49Z; 22 author replies. About 50 other Show HN posts by the same author scored 1–55. 123 public repos; next best 235 stars. |
| F4 | colibrì star curve | <https://pasqualepillitteri.it/en/news/7923/colibri-glm-5-2-744b-25gb-ram-en>; `gh api "repos/JustVugg/colibri/forks?sort=oldest&per_page=100&page=N"` | 4,611 stars and 403 forks near 07-12; more than 28,000 by 09-13; 53,547 on 11-26. Fork #401 is dated 07-12, agreeing with the press figure. Fork dates: #901 07-14, #1901 07-27, #2401 08-07, #2901 09-08, #3901 09-22, #4401 10-08, #5401 11-03, #6401 11-21. |
| F5 | Is the growth organic | Stargazer REST and GraphQL; ClickHouse `github_events` | Account-level check not possible (404 or empty for every repo tried; the public archive is lossy from mid-2026). Checkable signals are organic: HN thread, multi-language press, distro packaging, 667 issues and about 1,590 PRs by others, fork/star ratio rising from 8.7% to 12.1%. |
| F6 | Baseline §3: Strata is "an engine specialised for one model, Apple Silicon" | `gh api repos/Niko1221/Strata`; README; `docs/MAC.md`; `docs/COMMUNITY_BENCHMARKS.md` | Wrong. 48,309 stars, 5,449 forks, 1,619 open issues, created 2026-09-24, MIT. Desktop app with Windows, Linux and Mac installers, several models, 8 README languages, a draft benchmark protocol for itself. Mac: experts streamed from SSD; 13–14 tok/s (Q2_0) on an M4 Mac mini 32 GB; about 8.3 with a 5.7–9.3 GB arena (its own figures, not reproduced). |
| F7 | Baseline §3: Edge0 is an MLX "preview" | `gh api repos/Edge0-AI/Edge0`; README | Out of date. 12,313 stars; a company with its own models; five platforms; unified engine 2026-11-04; 145B and 120B models 2026-11-13; flag `--resident-budget-gib N`; benchmarks capped by cgroup. HN 358 points on 2026-11-12; an earlier post got 2. |
| F8 | Baseline §3 lists four other efforts | `gh api repos/...`; HN Algolia | Incomplete. Missing: antirez/ds4 (24,460 stars, HN 499), carloslfu/slotstream (678 stars; Show HN 3, then 240 points), wici-ai/inferssd (1,309 stars; "builds on llama.cpp"; macOS Metal), and a tail at 0–60 stars. |
| F9 | Baseline: "whether the llama.cpp RFC moved after May 2026" was not checked | Discussion #23324; PRs #30637, #31233, #30966, #23440; `docs/moe-cache.md` | It moved. The discussion is unchanged (7 upvotes, 5 comments). `llama_moe_cache` is in master: about 32 PRs since October; flags `--moe-cache-mib`, `--moe-cache-cpu-share`; RAM to device memory only. Maintainer on #23440, 2026-11-14: "I'm looking for a generic NVMe/SSD disk solution which fits neatly with moe-cache." |
| F10 | Baseline §4: the pager is "a small patch that could go upstream" | PRs #23238, #26563, #31469, #23440; llama.cpp `CONTRIBUTING.md` lines 9–52 | Contradicted. #23238 closed on the day it opened as an AI-policy violation; #26563 (+1,405 lines) and #31469 (+9,012 lines, 61 files) closed unmerged; #23440 (+824/−69) open since 2026-05-20 with a "Large PR" flag. Rules: features begin as an issue; AI use disclosed; one hour of manual review per 200–400 lines; posts and PR descriptions not written by AI; one open PR for new contributors. Maintainer, 2026-11-15: "If you have a macbook I don't think it'll be helpful." |
| F11 | Baseline: Ollama, LM Studio, MLX not checked | ollama issue #17557, PR #16146; mlx-lm issue #1438, PR #1588 | Ollama: both open, nothing shipped. mlx-lm: request open since 2026-06-27 (32 comments); PR closed unmerged 2026-08-21. LM Studio: not checked; unverifiable here. |
| F12 | Baseline §2: "Metal (partial)"; "Apple Silicon is second-class" | Clone at e479104 (2026-11-22): README lines 424–430, `c/backend_metal.*`, `docs/metal.md`; `gh api search/issues` for `metal in:title` | Partly out of date. Metal backend merged in PR #72 on 2026-07-13; 94 issues and PRs have "Metal" in the title; macOS release archives are built with Metal. Still true: the one-step setup builds for CPU. |
| F13 | A memory budget is a distinctive hook | READMEs of Edge0, slotstream, inferssd, quantprobe; llama.cpp `docs/moe-cache.md` | Not distinctive. Edge0 `--resident-budget-gib`; slotstream "Auto mode chooses a memory budget" and `doctor --memory-gb 40`; inferssd "measures your machine"; llama.cpp `scripts/moe-cache-tune.py`; quantprobe "Know your tok/s before you download". |
| F14 | A neutral cross-engine benchmark exists | `gh api search/repositories`, seven queries | None recognised. Attempts: willeyh-git/moe-offload-bench (0 stars), elvatis/moe-offload-atlas (0), chenhz01/moe-disk-stream-bench (1), FedericoTs/quantprobe (93; two Show HN posts at 4 and 5 points). |
| F15 | The working name is usable | `gh api search/repositories?q=flamingo+in:name`; npm; Homebrew | Collides with DeepMind's Flamingo model (2022) and mlfoundations/open_flamingo (4,115 stars). npm `flamingo` is taken. No Homebrew formula or cask. |
| F16 | Hugging Face `experts_offload`; Tom's Hardware article; Reddit threads; Strata's launch channel | Fetch failed twice, or not reachable | Not verified. Treated as unknown throughout. |

## 5. Changes to the proposal

Edits to baseline §4, in its own order:

1. **Positioning.** Replace the sentence with: "Measure and compare every MoE engine on your machine
   under one memory cap; get the best engine, file and flags for that cap." Drop the 15 tok/s target;
   the tool reports speeds, it does not promise one.
2. **"Do not write a new engine."** Extend to: "Do not write or fork an engine." Delete "Build on a
   fork of llama.cpp".
3. **Component 1 (expert pager in C++).** Remove. Replace with engine adapters pinned by commit.
   Delete "a small patch that could go upstream" (F10).
4. **Component 2 (learned placement).** Replace with measured rows per machine class, public and
   reusable by any engine. Leave prerouters to the engines.
5. **Component 3 (TypeScript control plane).** Promote to the product: probe, plan, run, record,
   publish. Keep "one binary through Homebrew, no Python".
6. **Component 4.** Keep the correctness gate. Delete "doubles as marketing"; add neutrality rules
   (§3.8) and state that the project ships no engine of its own.
7. **Phase 0.** New go/no-go: on the owner's Mac, can one memory cap be enforced and verified for at
   least three engines, with run-to-run spread under 5%, and do the engines differ enough at the
   same cap to be worth a table? Add a second gate: the method is shown to two engine maintainers
   (owner-approved, owner-written) and neither rejects it. Time box: two weeks.
8. **Phase 3 (CUDA/Vulkan).** Replace with community-submitted rows for hardware the owner lacks.
9. **Risks.** Add: more than twelve entrants including Strata; the upstream cache already merged;
   llama.cpp's AI-usage policy; one-machine credibility; the cap may be unenforceable on macOS.
10. **§2 and §3.** Correct the Strata and Edge0 rows, add ds4, slotstream and inferssd, and update
    colibrì's Metal status (F6, F7, F8, F12).
11. **Name.** Replace the working name (§3.5).
12. **If the owner keeps v1 regardless.** Phase 0 must include Strata, slotstream, inferssd and
    llama.cpp master with its expert cache on the same machine, and continue only at about 1.3 times
    the best of them at the same real footprint.

## 6. MVP feature candidates

For the re-scoped tool. Rows F1–F5 and F8 exist mainly to make the launch credible and shareable.

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| GTM-F1 | `bench` command: one engine, model and cap per run; decode and prefill tok/s, cold and warm, peak footprint, versions; writes a hashed result file | A reproducible row; the unit people share | L | Depends on GTM-F3 | Must |
| GTM-F2 | Engine adapters pinned by commit: llama.cpp master, colibrì, Strata, slotstream; Edge0 if a model fits | The comparison nobody else publishes | L | Engines change weekly; adapters rot | Must |
| GTM-F3 | Memory-cap definition and verifier: one documented unit, measured the same way for every engine; a run over the cap is a failed row | Makes "X GB" mean one thing | M | May be infeasible on macOS (GTM-10) | Must |
| GTM-F4 | Correctness column: temperature-0 token agreement with a fully resident run of the same weights | Separates fast from wrong | M | Weight formats differ across engines | Must |
| GTM-F5 | Results page: static site, filters by machine class and cap, permalink and image card per row, raw logs linked | Press and posts can cite one row | M | Low | Must |
| GTM-F6 | `plan` command: probes the machine and prints the best engine, file and exact command for N GB, from measured rows | Personal entry point; users post their own answer | M | Thin data at launch gives poor advice | Should |
| GTM-F7 | Submission flow: result files by pull request; CI validates schema, hashes and version pins | Scales past one laptop | M | Fabricated results; needs spot checks | Should |
| GTM-F8 | Method and dispute document: rules, vendor-recommended flags, correction process | Lets engine authors accept the numbers | S | None | Must |
| GTM-F9 | Homebrew install of one binary, no Python | A 30-second trial | M | Signing, binary size | Should |
| GTM-F10 | `launch <agent>`: start the chosen engine and connect a coding agent to it | Bridge to the owner's developer-tooling audience | M | Scope creep; slotstream and Strata already do it | Could |

## 7. Questions

For the owner:

1. Reputation with whom: the local-LLM community, the TypeScript and developer-tooling community, or
   future employers? The recommended tool serves the first two; an engine fork serves none well.
2. Is "a few hundred to low thousands of stars, cited by engine maintainers" an acceptable result
   for about 60–100 Opus 5.5 hours plus a few hours of triage a week? If the bar is 10k stars, stop.
3. Will you write upstream posts yourself, without AI, and answer a launch thread for a full day?
   colibrì's author replied 22 times; llama.cpp bans AI-written posts.
4. Can you free 150 GB of disk or add an external NVMe? Without it the 125B class cannot be measured.
5. Are you willing to ship no engine at all, so the tool can stay neutral?

For other roles:

1. **Systems / performance:** can a hard memory cap be enforced and verified for third-party engines
   on macOS, where there are no cgroups, and what should "X GB" count (process footprint, wired
   memory, file cache holding mapped experts)? If not, GTM-F3 and the recommended vehicle fail.
2. **Engine / C++:** on a 24 GB M5, how close does llama.cpp master with its expert cache and mmap
   already come to the RFC PoC, Strata and slotstream at the same footprint? If within about 20–30%,
   v1's pager has no launch-day advantage at all.
3. **Product:** is there a user for "125B at 15 tok/s within 8 GB" who is not already served by
   slotstream or Strata on a Mac? No published figure reaches that target (F6; slotstream reports
   20.9–23.7 tok/s at a 33 GB budget on a 48 GB M5 Pro).
4. **Security:** what is the minimum bar for a tool that downloads and runs five third-party engines?
5. **Maintainer / architecture:** how many hours a month does it take to keep five adapters working
   against engines that merge 300–600 PRs a month?
