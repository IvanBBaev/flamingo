# 08 — Senior Product Manager (PRD)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Lens: who needs this, against which alternative, and what is the smallest product that proves
it. Every check below was made on 2026-11-26 with read-only `gh api` calls and web fetches.
Nothing was built, run, installed or downloaded. Numbers published by a project about itself
are labelled "author-reported"; none was reproduced.

## 1. Verdict

**CONDITIONAL GO — for a re-scoped evidence spike only. Score: 4/10.**

As written, v1 is not a product I would back: its headline promise (a memory knob) already
ships in three competitors, and its headline result (Qwen3.6-35B-A3B at 15 tok/s on a 16 GB
Mac with identical output) was published on 2026-09-29 by a project that has 17 stars today.
Attention in this field went to two other things: the spectacle of a frontier-size model on
weak hardware (colibrì) and a one-click 125B coder for gaming PCs (Strata, 48k stars in two
months); neither is the proposed segment. A narrow gap is real: no maintained tool runs the
30–35B MoE class with Metal on a 16–24 GB Mac, inside the GGUF ecosystem, with a one-command
install and a tested coding-agent path. I support two weeks of Phase 0 only if it is rebuilt
to test that gap, with no product code before its gates pass. If the gates fail, the right
output is a published measurement and notes for upstream, not a product.

Conditions:

- **C1.** Replace the positioning with an outcome promise (PRD-3, section 3.1 Q3).
- **C2.** Phase 0 measures an agent-shaped workload and the total memory footprint, not decode
  speed over weights alone (PRD-5).
- **C3.** The quality comparison against the dense model that fits is run and passed before
  Phase 1 (PRD-4).
- **C4.** A demand probe with a numeric threshold is passed before Phase 1 (PRD-1).

## 2. What is strong

- **The gap is specific and checkable.** Strata's `docs/QWEN36.md` says of Qwen3.6-35B-A3B:
  "The Intel Arc and Mac engines do not run it"; its `docs/MAC.md` says "a Mac under 16 GB of
  unified memory is told the model does not fit" and streams only on 32–64 GB Macs. colibrì
  builds CPU-only on macOS and runs a model that fits about 10 times slower than Ollama
  (issue #2921). llama.cpp's merged MoE cache is a VRAM / host-RAM tier for discrete GPUs
  (`docs/moe-cache.md`); the disk tier is not merged (PR #31469 closed, RFC #23324 idle).
- **The speed claim has an existence proof on the target class.** AiiStream Q3.6 reports
  15.0 tok/s (lab) and 11.8 tok/s (other apps open) on a 16 GB M5 with output byte-identical
  to stock `mlx_lm`; the RFC PoC reports 15.7 tok/s at 7.8 GiB wired on an M3 Pro. Both are
  author-reported. Phase 0 is therefore a reproduction, not research.
- **Building on llama.cpp is the right product decision.** `llama-server` already ships an
  OpenAI-compatible API, an Anthropic-compatible `/v1/messages`, prompt caching (on by
  default) and slot save (`tools/server/README.md` lines 10, 227, 232, 1843–1903). Two of the
  four integrations in the brief cost close to nothing.
- **Exact output is a claim users can check and competitors have missed.** Strata's Mac engine
  ignored per-request sampling parameters (#3006) and produced garbage output on an M2 Max
  (#2323); the baseline lists colibrì's GPU correctness issues.
- **The owner's skills sit where the incumbents are weakest.** colibrì's packaging request
  (#1852) is open with 16 comments and it needs Python at runtime; its agentic-coding thread
  (discussion #498) reports unreliable tool calls. Strata's `strata connect` for seven coding
  agents shows that this layer is what users reach for.
- **Phase 0 has a kill gate.** The gate is right in principle; its thresholds are wrong.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| PRD-1 | P0 | Demand in the stated segment is unproven, and the one natural experiment is negative. AiiStream Q3.6 delivers the v1 headline (Qwen3.6-35B-A3B, 16 GB M5, 15.0 tok/s, byte-identical, OpenAI server with tool calling, Apache-2.0) and was announced on the Hugging Face forum on 2026-10-01. Two more Mac projects do the same with less polish. Confound: none has packaging or any distribution effort. | `gh api repos/apirathaiya/aiistream-q3.6` → 17 stars, 3 forks, 0 issues, created and last pushed 2026-09-29. `mabaeyens/mira-core` 3 stars; `walter-grace/expert-sniper` 2 stars. Forum post: <https://discuss.huggingface.co/t/running-qwen3-6-35b-a3b-on-a-8-16-gb-mac-at-15-token-s/182775> | Treat demand as unproven. Before Phase 1, publish the Phase 0 measurement and a reproducible benchmark script, and continue only above a stated threshold (K3 in section 3.1 Q7). | S | CONFIRMED |
| PRD-2 | P0 | The baseline's competitive map is wrong in a way that changes the positioning. Strata is not "an engine specialised for one model, Apple Silicon": it is a desktop app for Windows, Linux and macOS with four model families, OpenAI and Anthropic APIs, `strata connect` for seven coding agents, a "Pick by memory" guide and `strata launch --plan`. Edge0 is a team that trains its own models; its newest models run on a fork of Strata. The field has two products near 50k stars, not one. | `gh api repos/Niko1221/Strata` → 48,310 stars, 5,449 forks, 1,619 open issues, created 2026-09-24, MIT. `gh api repos/Edge0-AI/Edge0` → 12,314 stars, created 2026-09-08. Strata README, `docs/MODELS.md`, `docs/MAC.md`. | Rewrite baseline §3. Position against Strata on small Macs, not against colibrì in general. | S | CONFIRMED |
| PRD-3 | P0 | "Tell it how much memory you give it" is a mechanism, not an outcome, and it does not differentiate. Three competitors already expose a memory knob or plan by memory. | colibrì: `./coli serve --model … --ram 10 --cap 10` (issue #2921 body). Strata: "Pick by memory", plan command, arena sized automatically from available memory (`docs/MODELS.md`, `docs/MAC.md`). llama.cpp: `--moe-cache-mib N` plus `scripts/moe-cache-tune.py` (`tools/server/README.md` line 82, `docs/moe-cache.md`). | Make the headline an outcome (section 3.1 Q3). Keep `--mem` as a flag. | S | CONFIRMED |
| PRD-4 | P0 | The quality argument is not shown anywhere. I found no comparison of a paged 30–35B MoE with the best dense model that fits in the same memory. The only data are vendor tables for other size pairs, and they put the gap in agentic tasks, not in knowledge tasks. Users of low-bit packs report weak answers. | Vendor-reported: Qwen3.6-35B-A3B 73.4 against dense Qwen3.5-27B 75.0 on SWE-bench Verified (<https://github.com/mike7seven/qwen3x-series-comparison>, repeating Alibaba's table). Vendor-reported, Edge0 README: Qwen3.8-27B against the 125B Qwen3.8-Flash-Next: DeepSWE 42.2 / 58.7, GPQA-Diamond 89.2 / 91.7. Strata #935 "The models are subpar." (28 comments; closed as "model and quantization, not the engine"). No public figure found for a dense 8–14B model. | Run the experiment in section 3.1 Q4 before Phase 1. Stop if the margin is under 10 points. | M | PLAUSIBLE (absence of evidence; the cited numbers are confirmed as vendor-reported) |
| PRD-5 | P1 | The Phase 0 gate measures the wrong thing. "15 tok/s within 8 GB" is decode speed over weights. Coding agents are bound by prompt reading and by the KV cache, and that is where the incumbents fail. The PoC's rule `ub * n_expert_used <= n_slots` gives a micro-batch of 2 at 16 slots and top-8 routing. | colibrì discussion #498: "the Prefilling was extremely slow". Strata #3623: "Agent turn is ended after 4 minutes while the local engine is still reading a long prompt". Strata `docs/MAC.md`: streaming prefill 62.5–109 tok/s on a 4K prompt (32 GB M4); by arithmetic a 12k-token prompt takes about 2–3 minutes cold. RFC #23324 states the micro-batch rule. AiiStream publishes no prefill figure. | Gate on four numbers: decode tok/s; cold prefill tok/s on a 12k-token prompt; warm time-to-first-token with the prefix cached; peak process footprint including KV at 16k context. | M | CONFIRMED (sources); the 2–3 minute figure is my arithmetic on author-reported numbers |
| PRD-6 | P1 | Commoditisation is under way, not a future risk, and it is uneven. The GPU expert cache went from merge to LM Studio in 22 days. Profile-based placement and hot-expert pinning are open upstream. The disk tier for unified memory is not merged. Ollama inherits slowly. | llama.cpp PR #29887 merged 2026-10-07. LM Studio changelog, Bionic 1.1.10, 2026-10-29: "Experimental MoE expert GPU cache setting for llama.cpp MoE models." PR #30594 and #26414 open; PR #31469 closed unmerged 2026-11-10; RFC #23324 last updated 2026-09-21. Ollama #11772 (CPU offload of MoE weights) open since 2025-08-07 with 74 thumbs-up. | Plan as if upstream gains a Metal disk tier within six months. Put durable value in what upstream will not build: budget planning, agent recipes, the benchmark. Keep the control plane able to run on stock llama.cpp. | M | CONFIRMED |
| PRD-7 | P1 | The owner cannot measure the target segment on owned hardware, and the upper end of the model range does not fit on the disk. An 8 GB budget on a 24 GB Mac is not an 8 GB Mac, because macOS uses the free RAM as file cache. | AiiStream README: "Free RAM matters… macOS keeps recently read model files in its file cache, and AiiStream benefits from it"; 15.0 tok/s in the lab against 11.8 with other apps open; its 8 GB figure is "an estimate". colibrì #1614: the macOS planner over-trusts free memory and "32 GiB budget is slower than 16 GiB on a 48 GB Mac". Baseline §2: Qwen3.8-Flash-Next IQ2_XS is 80 GB on disk; baseline §5: 84 GB free. | State every claim as "N GB budget on a 24 GB Mac under a named load". Recruit 16 GB testers through the benchmark script. Make no 8 GB claim. Cut the range to the 30–35B class. | S | CONFIRMED |
| PRD-8 | P1 | On the owner's 24 GB machine the product competes with a lower quantisation, not with "does not fit". The clean "does not fit" case is the 16 GB Mac. | 4-bit Qwen3.6-35B-A3B is about 20 GB (AiiStream download) to 23 GB (baseline §2). A 3-bit imatrix GGUF is 15.44 GB and is published "for machines with 24GB+ RAM" (<https://huggingface.co/macwhisperer/Qwen3.6-35B-SuperMoE>). | Add "3-bit, fully resident" as a baseline in every benchmark. Promise 24 GB users free memory for other work; promise 16 GB users that the model runs at all. | S | CONFIRMED (sizes); the speed outcome is PLAUSIBLE |
| PRD-9 | P1 | The API work in component 3 duplicates what the base already ships. | `tools/server/README.md` line 10: "Anthropic Messages API compatible chat completions"; lines 1843–1903: `/v1/messages`, `/v1/messages/count_tokens`; line 227: prompt caching on by default; line 232: `--slot-save-path`. | The control plane supervises `llama-server` and does not reimplement or rewrite the API in the MVP. Spend the effort on verifying tool calls per agent. | S | CONFIRMED |
| PRD-10 | P1 | "A small patch that could go upstream" conflicts with how the project will be built. Upstream turned away a large, AI-described streaming PR, and the owner's implementation model is autonomous AI sessions. | PR #31469: +9,012 / −86 in 61 files, flagged by the project bot for size, multiple backends and an AI-generated description; a collaborator asked "How is this different to moe-cache + load_mode dio ?"; closed unmerged. | Decide before Phase 1: upstream-first (small, human-reviewed PRs, join RFC #23324 first) or a maintained fork. Through this lens, merged upstream work is the outcome that best serves a reputation goal. | S | CONFIRMED |
| PRD-11 | P2 | The value rests on one model family staying the best in its class and staying sparse in its expert use. | RFC author, 2026-07-27: "it's not guaranteed that a model's experts will be sparse… knowledge in DS4 was distributed more uniformly across experts". A dense Qwen3.8-27B exists. | Support one named model in the MVP, claim no generality, review the model landscape each quarter. | S | CONFIRMED (quote); the risk is PLAUSIBLE |
| PRD-12 | P2 | Stars do not measure the assumed goal. colibrì's stars came from a spectacle launch, and its engagement per star is thin. | Hacker News: "Show HN: Getting GLM 5.2 running on my slow computer", 937 points, 240 comments, 2026-07-09 (<https://hn.algolia.com/api/v1/search?query=colibri%20MoE%20LLM&tags=story>). 80 discussions in total with 1–4 upvotes each; most-commented issues carry 0–4 reactions. | Measure reputation by merged upstream work, third-party benchmark reproductions and release downloads; treat stars as secondary. | S | CONFIRMED |
| PRD-13 | P3 | An Ollama-compatible API with Ollama model names is the least valuable integration and carries a standing maintenance cost. | Reasoned: clients that speak the Ollama API almost always speak the OpenAI API too; a name map must track another project's catalogue. | Leave it out of the MVP. | M | PLAUSIBLE |

### 3.1 Answers to the brief's questions

**Q1. Segment and job to be done.** The segment I can defend is developers with a 16–24 GB
Apple Silicon Mac who already run local models (Ollama, LM Studio, mlx-lm) and want one that
is good enough to drive a coding agent. When the model does not fit, published guides for
Qwen3.6-35B-A3B on 16 GB tell users to take a 3-bit quant, close other apps, prefer MLX to
Ollama, or pick a dense sibling (secondary sources, not verified beyond the search results).
Tracker evidence of the pain exists but points elsewhere: Ollama #11772 (74 thumbs-up) is
about VRAM on discrete GPUs, and mlx-lm #1438 (32 comments, 11 reactions) asks for a 395 GB
model on a 128 GB Mac. Direct evidence that owners of 8–32 GB Macs want paging, at the price
of a several-fold speed loss, is thin (PRD-1). The 8 GB Mac is not a segment I would name: no
project has measured it, and AiiStream's own 8 GB number is an estimate.

**Q2. Why colibrì has its stars.** Spectacle and a research community. The launch post was
"Getting GLM 5.2 running on my slow computer" (937 points). The maintainer describes the
project as "making something possible that, not too long ago, simply seemed out of reach"
(discussion #955). The most-commented threads are research and giant-model benchmarks on
large machines (#119, 53 comments; #82, 4×A100 with 4 TB RAM), and the agentic-coding thread
(#498) has two upvotes and reports broken tool calls. Daily practical use is weakly evidenced.
Strata grew almost as large in two months with a different pull: one-click install, a 125B
coder on an 8 GB NVIDIA card, coding-agent wiring. Hacker News gave Strata 5 points, so its
audience came from elsewhere; I did not trace it. For the proposal this means that "interactive
speed in a budget, giants out of scope" gives up the spectacle that built colibrì and enters
the practical contest, where Strata leads everywhere except small Macs. The product must then
be judged on practical outcomes, not on tok/s.

**Q3. The promise.** I pick **"a local model for coding agents on a 16 GB Mac"**, widened to
16–24 GB because that is what the owner can measure, with "your IDE and Docker still open" as
the qualifier. The memory budget is a flag (PRD-3). "Run the next size up" is colibrì's and
Strata's promise, and on a small Mac the next size up is the same 35B model that earned
AiiStream 17 stars; it does not say why the user wants the bigger model. "Keep your machine
usable" is a real benefit but nobody chooses a model runner for what it leaves alone. The
coding-agent promise is the only one of the four where demand is visible (Strata's `connect`,
colibrì #498, a forum thread "Can this model run well on a Mac mini with OpenCode?" with 341
views), where a larger model has a measurable edge over a small dense one (the vendor tables
in PRD-4), where the alternative has a real cost (a paid cloud API that sees the code), and
where the owner is a user. Its risk is prompt reading speed (PRD-5). That is why it is the
right test: if it fails, what remains is a chat demo that loses to a dense model several
times faster.

**Q4. The quality argument.** Not shown (PRD-4). The experiment that would show it:

- Budgets: 8 GB and 12 GB of peak process footprint on the M5.
- Arm A: Qwen3.6-35B-A3B at 4 bits, paged inside the budget.
- Arm B: the best dense model whose 4-bit file runs fully resident inside the same budget,
  chosen by its published agentic score before the run.
- Arm C: the 3-bit 35B fully resident, with no budget, as the reference for 24 GB users.
- Tasks: 40 offline agentic coding tasks in TypeScript/Node from a public set, one agent
  harness, temperature 0.
- Metrics: task success, wall-clock per task, tool-call failure rate.
- Pass: A beats B by at least 10 percentage points at the same budget, and A's median
  wall-clock is at most three times B's. Otherwise the argument is false for this class.
- Cost: about 20 hours of machine time by my estimate (40 tasks, three arms, about 10
  minutes each); the QA role should confirm.

**Q5. Integrations, ranked.**
1. OpenAI-compatible API: required by every client and already in `llama-server`.
2. Coding agents and editors: this is the product. Two tested recipes and a `connect` command.
3. Anthropic-compatible API: needed for one agent family; already in `llama-server`, which
   makes "no strong claims of compatibility", so the work is testing, not building.
4. Ollama API and model names: last (PRD-13).

**Q6. Competitive response.** See PRD-6. If llama.cpp merges a disk tier for unified memory,
LM Studio will have it within weeks and Ollama much later. What remains is budget planning,
adaptation to memory pressure, agent-ready packaging and the benchmark. The version that
survives is upstream-first: help land the Metal disk tier, keep the control plane independent
of the fork, and on merge day delete the fork and continue on stock llama.cpp. A fork that
competes with upstream on the pager does not survive, and PRD-10 shows the upstream route has
its own entry cost.

**Q7. MVP, metrics, non-goals, kill criteria.** The MVP is the "Must" rows of section 6: one
model, one platform, one command, two agents, one public benchmark.

Success metrics for a reputation goal, 30 days after release: at least 10 benchmark results
submitted from Macs the owner does not own; at least one upstream pull request merged or the
RFC citing the work; at least 1,000 stars (calibration: 17 for AiiStream without
distribution, 12.3k for Edge0 with a team); at least 25 issues from distinct users about use
rather than installation.

Non-goals: any GUI; a second model; claims for 8 GB Macs; models above the 35B class; CUDA,
Vulkan, Windows, Linux; a trained prerouter; a new model format or requantisation; the Ollama
API; vision; multi-user serving; a model hub.

Kill criteria (assumed start 2026-11-30; thresholds are my assumptions):

- **K1, by 2026-12-14 (speed).** Qwen3.6-35B-A3B at 4 bits on the M5, peak footprint at most
  8 GB at 16k context: decode at least 15 tok/s, and either cold prefill of at least
  150 tok/s on a 12k-token prompt or warm time-to-first-token of at most 5 s. Decode fails:
  stop. Only prefill fails: retry at 12 GB; if that passes, continue for 24 GB Macs only;
  otherwise stop.
- **K2, by 2026-12-21 (quality).** The Q4 experiment. Margin under 10 points: stop.
- **K3, by 2027-01-15 (demand).** Publish the Phase 0 numbers and the benchmark script, with
  no product. Fewer than 5 independent reproductions and fewer than 200 stars within 21 days:
  do not start Phase 1; publish the write-up and offer the findings to RFC #23324.
- **K4, at any time before release.** Upstream merges a disk tier for Metal: drop the fork,
  ship the control plane only, or stop.
- **K5, release plus 30 days.** Fewer than 1,000 stars and fewer than 10 third-party
  results: maintenance mode, no Phase 2.

**Q8. The goal assumption.** Keep reputation; change what is expected to earn it. A third
engine after two 50k-star products earns little. A reproducible benchmark that others cite,
and merged upstream work, earn more for less. I see no commercial angle for one developer:
the incumbents are Apache-2.0 and MIT, funded by sponsors (Strata) or by a team with its own
models (Edge0), and there is no asset here to price. The audience should narrow to
TypeScript/Node developers on 16–24 GB Macs who use coding agents, because the owner is one
and can use the product daily. A professional-niche angle (developers on enterprise platforms
who may not send customer code to a cloud model) is plausible; I have no evidence for it and
it would not change the MVP.

**Q9. UI beyond a CLI and an API.** No. For the chosen promise the user interface is the
agent or the editor. Strata's most-commented issue is "Strata app should be separate repo
from Strata Engine" (#3330, 52 comments), and its GUI updates have broken engines (#3456,
#6048). The CLI needs two things a GUI would otherwise provide: a `plan` report (what will
run inside this budget and how fast) and a one-line live status (footprint, expert hit rate,
tok/s). A menu-bar indicator is a later option.

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| colibrì: 53,545 stars, 6,481 forks, 151 open issues, created 2026-07-01, Apache-2.0 | `gh api repos/JustVugg/colibri` | Confirmed (53,548 stars at the time of the check). |
| colibrì #2921: OLMoE 13–14 tok/s against about 145 for Ollama on a 16 GB M5 Air | `gh api repos/JustVugg/colibri/issues/2921` | Confirmed. Open, 5 comments, 0 reactions, filed 2026-11-19. The body also shows the `--ram` and `--cap` flags. |
| RFC #23324: measurements, 7 upvotes, 5 comments, not merged | Read the discussion through `gh api` | Confirmed; last updated 2026-09-21. The baseline omits the row nearest the proposal's gate: 16 slots, 7.8 GiB, 15.7 tok/s. |
| "Whether the llama.cpp RFC moved after May 2026" (unchecked in baseline) | Read PRs #29887, #30594, #26414, #31469 | The RFC is not merged. Upstream merged a GPU expert cache on 2026-10-07, has profile placement and hot-expert pinning open, and closed a large disk-streaming PR on 2026-11-10. |
| "Whether the PoC code is public" (baseline §6) | Followed the RFC's link | Public as a PR in the author's fork (`kisasexypantera94/llama.cpp/pull/2`). Whether it builds on current `master` was not checked; building was out of bounds. |
| "Whether Ollama, LM Studio or MLX ship or plan expert offload" (unchecked in baseline) | LM Studio changelog; `gh search issues` in `ollama/ollama` and `ml-explore/mlx-lm` | LM Studio ships the GPU expert cache as an experimental setting (2026-10-29), no disk tier. Ollama ships neither; #11772 and #17557 are open. mlx-lm has an open request (#1438) with community implementations discussed in it; the state of the PR it mentions (#1588) was not checked. |
| Strata is "an engine specialised for one model, Apple Silicon" | `gh api repos/Niko1221/Strata`, README, `docs/MODELS.md`, `docs/MAC.md`, `docs/QWEN36.md` | Wrong. 48,310 stars, multi-model, multi-platform desktop app with agent integrations. It does not run Qwen3.6-35B-A3B on Mac. |
| Strata: "14.8 tok/s decode on a 32 GB MacBook M5" | Searched `docs/DETAILS.md` (1,836 lines) for `14.8`, `MacBook`, `M5`; read `docs/MAC.md` | Not found. The only "14.8" in `DETAILS.md` is a millisecond figure in a Windows RTX 5090 row. `docs/MAC.md` reports 7.37–9.14 tok/s on a 32 GB M4 Mac mini. Unverifiable. |
| Edge0: 35B MoE at 20.4 tok/s in 2.9 GiB; repo bench 14.9–17.7 | Edge0 README; AiiStream's comparison table | Partly confirmed, second-hand. 14.9–17.7 tok/s at 2.9 GiB on 24 GB is quoted with "int4 + trained LoRA, top-4, trained prerouter… modified (−3.9 pts avg vs fp16, their eval)". The result needs Edge0's own retrained model and changes the output. The 20.4 figure was not re-checked. |
| Hugging Face `experts_offload`: 13.9 tok/s, prefill 228 tok/s | Web search only | Unverified. A search result names PR 50717; I did not read it. |
| "One maintainer can win attention against… four other entrants" (01-roles §1) | Counted projects found in this review | At least nine besides colibrì: llama.cpp PRs, Strata, Edge0, AiiStream, mira-core, expert-sniper (all six checked through the GitHub API), and Hugging Face Transformers, SGLang SSD Expert Pack and iliria (named in sources, not checked). |
| The proposal needs to build OpenAI and Anthropic APIs | `tools/server/README.md` on llama.cpp `master` | Not needed. Both ship in `llama-server`. |

## 5. Changes to the proposal

1. **Positioning.** Replace the first sentence of §4 with: "A local model that can drive a
   coding agent on a 16–24 GB Mac, with the IDE and Docker still open." Define it by four
   published numbers: agent-task success, cold prompt-reading speed, warm time-to-first-token
   and peak footprint. Keep `--mem` as a flag, not the headline.
2. **Target.** Replace "30–125B MoE models on Macs with 8–32 GB" with "one named 35B-class MoE
   model on 16–24 GB Macs". Remove the 8 GB claim until someone with an 8 GB Mac measures it.
3. **"Do not write a new engine."** Keep. Add: "the HTTP API is `llama-server`'s; the control
   plane supervises it and does not reimplement it."
4. **Component 1.** Replace "a small patch that could go upstream" with an explicit choice:
   upstream-first, with small human-reviewed pull requests and participation in RFC #23324
   before any code is offered.
5. **Component 2.** Move learned placement out of the MVP. The evidence conflicts: the mlx-lm
   #1438 thread reports hot-set pinning losing to plain LRU and three null results for
   cross-layer prefetch on Qwen3.6-35B-A3B, while AiiStream reports +72.6% from look-ahead
   and upstream already has a profile PR open (#30594). The MLR role should settle this.
6. **Component 3.** Reduce to: budget planner, `serve`, `connect`, `plan`, `bench`, one pinned
   model download with checksums.
7. **Component 4.** Keep the correctness gate. Redefine the public benchmark as "agent task at
   X GB" with three baselines: the dense model that fits, the 3-bit resident 35B, and the
   paged 4-bit 35B.
8. **Phase 0.** Replace the single threshold with K1–K3 from section 3.1 Q7. Add the output
   for the failure case: a published write-up and notes for upstream.
9. **Phase 3.** Delete CUDA/Vulkan for 8 GB cards. That is Strata's home ground and the
   subject of llama.cpp's merged cache.
10. **Risks.** Add: prompt-reading speed for agents; the owner cannot measure the target
    hardware; competition from a lower quantisation on 24 GB; upstream's policy on large
    AI-written pull requests; a demand signal of 17 stars for the same headline.

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| F1 | Metal expert pager for one model (Qwen3.6-35B-A3B, 4-bit GGUF) on llama.cpp, with output identical to unmodified llama.cpp | The model runs on a Mac where it does not fit, or leaves memory free on one where it does | L | High: the constraint on micro-batch size; drift from upstream | Must |
| F2 | Budget planner: `--mem N` sets slot count, context and KV size; refuses with a reason when the budget cannot reach 10 tok/s | No tuning; no silent swap storm | M | Medium: macOS memory accounting (colibrì #1614) | Must |
| F3 | `serve`: supervises `llama-server` with OpenAI and Anthropic endpoints, prompt cache on, slot saved across restarts | Works with existing clients; a long agent prefix is read once | S | Low | Must |
| F4 | `connect` and tested recipes for two coding agents, with a tool-call smoke test | The promise itself: an agent session that works | M | Medium: tool calls at 4 bits; prompt-reading speed | Must |
| F5 | `bench` and a public results page: decode, cold prefill at 12k tokens, warm time-to-first-token, peak footprint, against the dense model that fits and the 3-bit resident model | Users can check the claim on their own Mac; produces the third-party data the owner cannot | M | Low | Must |
| F6 | Homebrew tap, one signed binary, no Python | Install in one command; the gap colibrì leaves open (#1852) | M | Medium: signing and notarisation (REL) | Must |
| F7 | `verify`: token identity against unmodified llama.cpp at temperature 0 | Trust in "placement only decides speed" | M | Medium: nondeterminism across batch sizes (server README line 606) | Should |
| F8 | `plan`: text report of what runs on this Mac at this budget and the expected speed | Sets expectations before a 20 GB download | S | Low | Should |
| F9 | Pool shrinking under macOS memory pressure | The machine stays usable when Docker or the IDE grows | L | High | Should |
| F10 | A second model with its own profile | Shows the approach is not tied to one release | L | Medium: expert use may not be sparse (PRD-11) | Could |

## 7. Questions

**For the owner**

1. Is the reputation you want that of "author of a tool people install" or "author of merged
   upstream work and a benchmark people cite"? The two lead to different builds.
2. Would you use a local coding-agent model every day on your 24 GB Mac at 12–15 tok/s? If
   not, who is the first user?
3. Can you borrow a 16 GB Mac for one day of measurements? Without it the main segment is
   unmeasured.
4. Will you accept stopping after Phase 0 with a write-up as the only output?
5. Does "we must build a competing product" mean a competitor to colibrì specifically, or is
   a benchmark plus a thin layer over llama.cpp acceptable?

**For other roles**

- **INF:** With 16 slots and top-8 routing the PoC forces a micro-batch of 2. What cold
  prompt-reading speed is reachable for a 12k-token prompt inside 8 GB on Metal, and does
  Strata's layer-major prefill (#3976: "32K prompts 2.0x faster, 0.47x drive reads") carry
  over?
- **GTM:** AiiStream published the same headline and got 17 stars. What, concretely, would
  make the same result earn attention, and is it the engine or the benchmark that earns it?
- **MLR:** Who is right about placement: the mlx-lm #1438 thread (LRU beats a pinned hot set;
  prefetch gives nothing) or AiiStream and colibrì (look-ahead gives +72.6%; 71.6%
  predictable)? Is component 2 worth anything in an MVP?
- **QA:** Can the experiment in section 3.1 Q4 run offline on one 24 GB Mac in about 20
  hours, and which public task set fits?
- **REL:** Fork or upstream-first, given how PR #31469 was received?
- **SEC:** `connect` writes into other tools' configuration files. Is that acceptable, and
  under what safeguards?
- **RED:** Is "help land the Metal disk tier upstream and publish the benchmark" a better
  vehicle for the owner's goal than any product?
