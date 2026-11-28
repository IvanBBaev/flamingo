# 10 — Red Team: independent due diligence (RED)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

All checks below were made on 2026-11-26 with read-only `gh api` / `gh search` / `gh pr view` /
`gh issue view` queries and by reading project documents fetched through the GitHub API. Nothing
was built, installed or run. "CONFIRMED" means the URL given contains the statement or number;
it does not mean the number was reproduced. Every performance figure in this report is the
publishing project's or a user's own measurement.

## 1. Verdict

**NO-GO for proposal v1 as written. Score: 2 / 10.**
The engine layer the proposal wants to write already exists three times over: llama.cpp merged an
MoE expert cache on 2026-10-07, the RFC author's Metal disk-offload PR reports 25.9 tok/s at
7.1 GiB peak RSS, and BigMoeOnEdge ships the proposed product shape on unmodified llama.cpp at
22.4 tok/s on a 16 GB Apple-silicon laptop. The wedge the proposal leans on ("Apple Silicon is
second-class in colibrì") is closing: a user measured colibrì's dev Metal build at 16.4–17.3 tok/s
in 2.3 GB on a 16 GB M5 Air four days before this review. The Phase-0 gate (15 tok/s within 8 GB)
is therefore already passed by other people's code, so passing it would say nothing about whether
to build. The premise "a small patch that could go upstream" is contradicted by the patch sizes,
by the maintainer's stated position on Mac-only work and by llama.cpp's AI contribution policy.
A re-scoped project that measures first and plans over existing engines (section 5) would be a
CONDITIONAL GO; a fork with its own pager is not.

## 2. What is strong

Parts of the case against collapsed under checking. They are reported here because they are the
proposal's real strengths.

- **The technique is real and needed on a Mac; "plain mmap is enough" is refuted.** Unmodified
  llama.cpp on CPU with mmap reaches 1.06 tok/s on an M1 16 GB with Qwen3-30B-A3B Q4_K_M, against
  2.68 for an expert streamer on the same machine
  (<https://github.com/jerryjokesalot/tinygiant>, README, bake-off of 2026-10-24), and 6.3 tok/s
  on an M4 mini 32 GB with Qwen3.8-Flash-Next Q2_0, against 14.1 for Strata's streamer
  (<https://github.com/Niko1221/Strata/blob/HEAD/docs/MAC.md>, "Measured on: Apple M4 Mac mini").
  The RFC author explains why: "Metal has to wire buffers before command execution begins.
  That's why 'trust the OS' approach does not work as good here"
  (<https://github.com/ggml-org/llama.cpp/discussions/23324>, comment of 2026-05-28).
- **The physics allows the target.** Five independent code bases report 15 tok/s or more for a
  20–24 GB MoE in a single-digit-GiB footprint on Apple Silicon (table in RED-4). The claim
  "15 tok/s within 8 GB is marketing" does not survive.
- **"Do not write a new engine" is the right instinct.** colibrì's one-C-file-per-family cost is
  real, and the project built on llama.cpp's public API (BigMoeOnEdge) supports "any MoE GGUF
  llama.cpp loads" with no per-model code (<https://github.com/Helldez/BigMoeOnEdge>, README).
- **colibrì's traction looks organic.** The star timeline could not be read (the stargazer API
  returned 404 for every repository tried, so this is an environment limit). The proxies are
  consistent with real use: 6,481 forks (12% of 53,547 stars), 65,793 downloads of the v2.1.0
  release assets and 39,069 of v2.0.0, 1,590 of 2,318 pull requests and 667 of 682 issues opened
  by accounts other than the owner (`gh api repos/JustVugg/colibri`, `.../releases`,
  `search/issues`). The "fake stars" attack is not supported.
- **Mac demand exists.** Issues mentioning macOS, Apple Silicon, MacBook or Metal: 179 of 682 in
  colibrì, 332 of 3,692 in Strata, 38 of 236 in BigMoeOnEdge (`gh api search/issues`, keyword
  match, so an upper bound). The segment is not imaginary; it is being served by others.
- **The model names are real within this ecosystem.** Qwen3.6-35B-A3B, Qwen3.8-Flash-Next,
  GLM-5.2/5.3, DeepSeek V4/V4.1 Flash and Kimi K3 appear consistently across llama.cpp PRs,
  Strata, ds4, BigMoeOnEdge and mlx-lm issues. Vendor pages were not checked.
- **Correctness is a genuine gap in the incumbents**, as the baseline says; it is the one place
  where an outsider with a test harness can add something nobody has (see section 5).

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| RED-1 | P0 | **The pager already exists upstream.** llama.cpp merged an LRU cache of MoE experts (`--moe-cache-mib`, `--moe-cache-cpu-share`, a tuning script) on 2026-10-07 with four follow-ups merged since. The RFC author rewrote the Metal disk-offload PoC on top of it on 2026-11-14 (`--moe-cache-disk`): Qwen3-30B-A3B Q6_K on an M3 Pro 36 GB, vanilla 41.9 tok/s at 23.6 GiB peak RSS; cache 8000 MiB 30.0 at 9.4 GiB; 5674 MiB 25.9 at 7.1 GiB; 2837 MiB 15.7 at 4.3 GiB. The maintainer wants a disk tier: "one more level of cache is the right idea". The baseline lists none of this. | <https://github.com/ggml-org/llama.cpp/pull/29887> (merged); <https://github.com/ggml-org/llama.cpp/blob/master/docs/moe-cache.md>; <https://github.com/ggml-org/llama.cpp/pull/23440> (open, 824 additions, 24 files; maintainer comments of 2026-11-14) | Delete component 1 (own pager in a fork). Treat upstream as the engine and track #23440 and its successor. | S | CONFIRMED |
| RED-2 | P0 | **The product shape already ships, without a fork.** BigMoeOnEdge (created 2026-07-10, Apache-2.0, 1,151 stars) is "built on llama.cpp", uses its public API ("an upgrade is a submodule bump"), runs any MoE GGUF, has an `--auto` planner that measures the machine, a desktop app, OpenAI- and Anthropic-compatible server and byte-identity gates. On a 16 GB Apple-silicon laptop: Qwen3.6-35B-A3B at 16K context 22.4 tok/s, a 10,850-token prompt prefilled in 31.8 s. That is components 1, 3 and 4 of the proposal. | <https://github.com/Helldez/BigMoeOnEdge> README; `docs/benchmarks.md` § Desktop; `docs/limitations.md` ("no fork for the serial path, and only a single ~25-line hook") | Before any code, measure it on the owner's machine (K1). If it meets the gate, the proposal has no engine or planner work left to do. | S | CONFIRMED |
| RED-3 | P0 | **The "Apple is second-class in colibrì" wedge is closing.** A user ran colibrì `dev` built with `METAL=1` on an M5 Air 16 GB, Qwen3.6-35B-A3B UD-Q4_K_M (22.1 GB), `sudo purge` before each run: decode 16.4–17.3 tok/s, prefill about 370 tok/s on a 2,004-token prompt, peak process footprint 2.3 GB. A Metal chain for Qwen3.8-Flash-Next is an open PR. Edge0 reports 24.8–24.9 tok/s at 3.43 GiB on an M5 16 GiB for its 35B model. Strata ships a Mac build with SSD streaming. | <https://github.com/JustVugg/colibri/issues/2921> (comment of 2026-11-22); <https://github.com/JustVugg/colibri/pull/2936>; <https://github.com/Edge0-AI/Edge0/blob/HEAD/docs/legacy-models.md> § Benchmark; <https://github.com/Niko1221/Strata/blob/HEAD/docs/MAC.md> | Rewrite the positioning: "better on a Mac than colibrì" expires when that branch is released. | S | CONFIRMED |
| RED-4 | P0 | **The Phase-0 gate cannot fail for the right reason, and it measures the wrong thing.** Already at or above 15 tok/s: RFC PoC 15.7 at about 7.8 GiB (16 slots; the baseline omits this row); PR #23440 25.9 at 7.1 GiB; BigMoeOnEdge 22.4; colibrì dev 16.4–17.3; Edge0 24.8. Reproducing one of them proves the technique, not the need for a new product. The gate also has no prefill term, no context depth, no competing load and no definition of "within 8 GB": the sources use peak RSS, `phys_footprint`, "arena" and process footprint, and Edge0 itself says the metrics "cannot be compared directly". Decode degrades with depth and with less free memory: BigMoeOnEdge fell from 22.4 to 8.6 tok/s deep in a 64K agent session; Strata fell from 13.5 to about 8.3 tok/s when the arena shrank from 11.5–14.7 GB to 5.7–9.3 GB. | <https://github.com/ggml-org/llama.cpp/discussions/23324> (results table); PR #23440; BigMoeOnEdge `docs/benchmarks.md` (agent session of 2026-11-07); Strata `docs/MAC.md`; Edge0 `docs/legacy-models.md` | Replace the gate with a decision rule (section 5.2): measure existing engines first; continue with own engine work only if all of them fail a fully specified test. | S | CONFIRMED |
| RED-5 | P1 | **"A small patch that could go upstream" is false on three counts.** Size: the three serious attempts are 824 additions in 24 files (#23440, whose author calls it "quite intrusive: it touches model loader, graph building, Metal backend"), 1,450 (#25294) and 5,386 (#30971). Stance: the maintainer declined #23440 as "not worth the opportunity cost", wants "a generic NVMe/SSD disk solution", and told a prospective contributor "If you have a macbook I don't think it'll be helpful". Policy: llama.cpp prohibits "Automated commits or PR submissions (may result in contributor ban)" and AI-written PR descriptions, and requires the contributor to "explain any change to a reviewer without AI assistance". | PR #23440 comments of 2026-06-01, 2026-11-14, 2026-11-15; <https://github.com/ggml-org/llama.cpp/pull/25294>; <https://github.com/ggml-org/llama.cpp/pull/30971>; <https://github.com/ggml-org/llama.cpp/blob/master/AGENTS.md>; `CONTRIBUTING.md` § AI Usage Policy | Drop the upstream claim from the proposal. If the fork survives review, budget it as a permanent private fork. | S | CONFIRMED |
| RED-6 | P1 | **A fork of this code path will be rebased weekly, and the clock is already running.** llama.cpp went from 1.0.0 (2026-11-13) to 1.1.0 (2026-11-25) in twelve days; the MoE cache had four follow-up merges in six weeks and two more are open from the same maintainer; at least ten other MoE cache or streaming PRs are open. The RFC author needed a full rewrite to follow the merged cache. Once a disk tier merges, Ollama and LM Studio inherit it; LM Studio already surfaces llama.cpp's MoE offload switches. | PRs #32190, #33043, #30112, #30966, #32157, #32636, #32076, #32515, #27861, #30594, #26414, #32212 in `ggml-org/llama.cpp`; <https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/1421> | Do not own code inside `llama_moe_cache` or the Metal backend. Sit above the public API or the server binary. | S | CONFIRMED (facts); PLAUSIBLE (rebase cost) |
| RED-7 | P1 | **One 24 GB Mac cannot validate the promised range.** The target is "8–32 GB Macs" and, in Phase 3, 8 GB CUDA/Vulkan cards; the owner has neither a smaller Mac nor any GPU. Streaming speed depends strongly on free memory and SSD (Strata above; colibrì 16.4 tok/s on an M5 Air against about 5 on an M2 mini with a 256 GB SSD). The top of the range does not fit the disk: Qwen3.8-Flash-Next Q2_0 downloads "roughly 66 to 84 GB" and carries a 28.8 GB n-gram table, against about 84 GB free. Parallel sessions cannot benchmark in parallel on one machine without invalidating each other's numbers. | Strata `docs/MAC.md` § Disk and § Measured; colibrì issue #2921; baseline §5 | Cut the claim to what can be measured: 20–25 GB MoE GGUFs on a 24 GB Mac. Remove Phase 3 until hardware exists. Serialise benchmark jobs. | S | CONFIRMED (inputs); PLAUSIBLE (parallel interference) |
| RED-8 | P1 | **Learned placement (component 2) has weak or negative evidence.** A llama.cpp contributor measured: "a top-32 'hot expert' list learned on half the workload covers only ~10% of the other half (uniform = 6.2%). Static pinning of experts is a dead end", while plain per-layer LRU-64 hits about 67%. An mlx-lm implementer found a hot set trained on the first half of a session loses to LRU on the second half, and the proposer retracted heat pinning. TinyGiant's calibrated non-uniform pinning gains 8.0% over uniform. The RFC author notes DS4 spreads knowledge "more uniformly across experts". An Edge0-style prerouter is trained and ships with Edge0's own models; that needs training compute the owner does not have. | <https://github.com/ggml-org/llama.cpp/pull/27861>; <https://github.com/ml-explore/mlx-lm/issues/1438> (comments of 2026-07-19); TinyGiant README § Pinning A/B; discussion #23324 (comment of 2026-07-27); <https://github.com/Edge0-AI/Edge0> README | Remove shipped hot-set profiles and the prerouter from the roadmap. Keep LRU as the engines provide it. | S | CONFIRMED |
| RED-9 | P1 | **"Identical output at temperature 0" is not a safe gate.** In #25294 a tester retracted a byte-identity claim: agreement with the resident path "degrades with generation length… by ~96 tokens only about 1 in 15 does", from floating-point accumulation across execution paths. Strata reports its Mac and CUDA engines at 95.4% top-1 agreement. BigMoeOnEdge does hold byte identity, but only by design constraints, and two of its own features break it. The gate as written will either fail for harmless reasons or be loosened under pressure. | PR #25294 (comment of 2026-09-06); Strata `docs/MAC.md`; BigMoeOnEdge `docs/limitations.md` § Limitations | Define parity as same-engine, same-kernel byte identity where the path allows it, and a stated tolerance (top-1 agreement, KL, perplexity delta) elsewhere. | M | CONFIRMED |
| RED-10 | P1 | **The promise contradicts the scope.** "The fastest possible model inside that budget" is, for 8 GB, usually a small model that fits: the baseline's own row shows OLMoE at about 145 tok/s on Ollama on a 16 GB M5 Air. An honest planner would often answer "run a resident model in Ollama", where this product adds nothing; BigMoeOnEdge says so in its own docs ("If the model fits in RAM, just run it resident"). And the top of the stated range is not met by anyone: Qwen3.8-Flash-Next (125B) reaches 14.1 tok/s on a 32 GB M4 mini in Strata with the machine to itself, and 7–9 tok/s on a 16 GB Apple laptop in BigMoeOnEdge. | baseline §2 (OLMoE row) and §4; BigMoeOnEdge `docs/benchmarks.md`, `docs/comparison.md`; Strata `docs/MAC.md` | Choose one promise: either "the largest MoE that stays interactive in N GB" or "the best answer per second in N GB". State the 125B case as out of reach on 8–24 GB. | S | CONFIRMED |
| RED-11 | P1 | **The base rate for a late entrant with this pitch is tens to a thousand stars.** Same positioning: TinyGiant ("Run 30B+ AI models on consumer laptops with 8-16GB RAM") 8 stars after three months; tinyserve 23; moe-pinner 0; BigMoeOnEdge, with phone apps, a desktop app and same-machine wins over Strata, 1,151 after 4.5 months. The large projects have something this proposal lacks: a first-mover date (colibrì), model-specific kernels two to four times faster (Strata, 48,301 stars), a well-known author (ds4, 24,460), or their own trained models (Edge0, 12,313). The baseline and 01-roles count "four other entrants"; there are at least ten. | `gh api repos/<owner>/<repo>` for jerryjokesalot/tinygiant, e1n00r/tinyserve, snakeice/moe-pinner, Helldez/BigMoeOnEdge, Niko1221/Strata, antirez/ds4, Edge0-AI/Edge0, danveloper/flash-moe (4,560), Luce-Org/lucebox (3,037), kvcache-ai/ktransformers (19,703) | If the goal is reputation, pick an artefact nobody else has (section 5.1, alternative A), not the eleventh engine. | S | CONFIRMED (counts); PLAUSIBLE (inference) |
| RED-12 | P1 | **All differentiating work is in the owner's weakest skill.** The hard parts are Metal buffer wiring, CPU–GPU synchronisation ("fixed overhead even with a 100% cache hit rate"), graph building and prefill partitioning (`ub * n_expert_used <= n_slots`, so 16 slots at top-8 means a ubatch of 2). The TypeScript control plane is the commodity part. The owner would be approving C++ they cannot debug, which is also exactly what the upstream policy forbids. The author of #30971 describes their attempt as a "loooong Codex interactive session" and it is still a draft. | PR #23440 § Known limitations; discussion #23324 § constraints; PR #30971 body; baseline §5 | Keep native code out of the owner's maintenance surface, or name a human C++ reviewer before Phase 1. | S | CONFIRMED (inputs); PLAUSIBLE (consequence) |
| RED-13 | P2 | **The baseline's competitor table is materially out of date.** Strata is not "specialised for one model, Apple Silicon": it supports several models, is Windows/Linux first, and has 48,301 stars; the "14.8 tok/s on a 32 GB MacBook M5" figure is not in its documents (nearest: 14.1 on an M4 mini 32 GB). Edge0 no longer has an "MLX backend" preview: since 2026-11-04 it has a GGML-based engine, and since 2026-11-13 145B/120B models on a Strata fork. No `experts_offload` PR or code was found in `huggingface/transformers`. ds4, BigMoeOnEdge, flash-moe, Lucebox and KTransformers are missing. | Strata README and `docs/MAC.md`, `docs/DETAILS.md` (grep for "14.8", "MacBook", "M5": no such claim); Edge0 README § News; `gh search prs --repo huggingface/transformers experts_offload` → `[]`; `gh api "search/code?q=experts_offload+repo:huggingface/transformers"` → `0` | Correct baseline §3 before the joint session. | S | CONFIRMED |
| RED-14 | P2 | **Published "GB" figures are probably optimistic for the owner's use case.** PR #23440 reads experts with plain `pread` (no `F_NOCACHE`) on a 36 GB machine with a 23.6 GiB file, so the page cache can hold most of the model and is not counted in RSS. On a 24 GB machine with an IDE, Docker and a browser, more reads would reach the SSD. BigMoeOnEdge measured a visible buffered-versus-uncached difference on a 16 GB Mac. | `gh pr diff 23440 --repo ggml-org/llama.cpp` (`moe_cache_pread`, no cache-bypass flag); BigMoeOnEdge `docs/limitations.md` ("macOS reads uncached…") | Measure with competing memory load and a purged cache; report `phys_footprint` plus file-cache state. | M | PLAUSIBLE |

## 4. Pre-mortem

It is 2027-05-26 and the project is dead or irrelevant. The five most likely causes, most likely
first, each with the sign that would have shown it early.

1. **The wedge was shipped by others before v0.1.** llama.cpp merged a generic disk tier under
   `llama_moe_cache`; colibrì released its Metal engines in the default macOS setup; Ollama and
   LM Studio inherited the upstream feature. *Early sign:* `--moe-cache-disk` or an equivalent
   appears in a llama.cpp release note; colibrì PR #2936 merges; a colibrì release makes Metal the
   macOS default. Two of these are already open pull requests.
2. **The fork ate the sessions.** Every week went to rebasing the pager onto a changed
   `llama_moe_cache` and Metal backend, not to features. *Early sign:* more than one conflicting
   rebase per week in pager files during Phase 1; a week whose merged work is only "sync with
   upstream".
3. **Nobody came.** The launch post reached a few hundred stars and no outside contributors, as
   TinyGiant and tinyserve did. *Early sign:* the Phase-0 benchmark write-up (the first public
   artefact) draws no discussion; no external issue in the first two weeks after a release.
4. **A native bug nobody could close.** A parity or memory-pressure defect in the Metal path
   outlasted the sessions' ability to fix it, and the owner could not judge the fixes.
   *Early sign:* a correctness gate red for more than a week; a session proposes relaxing the
   gate; the owner merges a C++ change they cannot explain.
5. **It worked on one machine.** Results held on the M5 24 GB and failed on 8 GB and 16 GB Macs
   with slower SSDs and under jetsam pressure, which the owner could not reproduce.
   *Early sign:* the first three external bug reports are all on hardware the owner does not own;
   Phase 3 cannot start for lack of a GPU.

A sixth, slower cause: model architectures move. Qwen3.8-Flash-Next already carries a 28.8 GB
table that cannot be paged by expert, and DS4 routes more uniformly, so "any 30–125B MoE inside
8–32 GB" narrows with each release.

## 5. Kill experiments

Ordered cheapest first. Hours are owner-plus-session wall-clock hours on the owner's Mac. None
was run in this review (running software was out of scope). The model for K1–K4 and K6 is one
Qwen3.6-35B-A3B Q4_K_M GGUF (about 21–22 GB), which fits the free disk.

| # | Experiment | Hours | Result that kills v1 | Result that supports v1 |
|---|---|---|---|---|
| K0 | Read the upstream state (done in this review). | 0 | A merged cache and an open disk-offload PR above the gate exist. **Observed: killed** the premise that the pager is unbuilt. | — |
| K1 | Build BigMoeOnEdge from its latest tag, run `--auto`, 256-token decode and a 10K-token prefill, with the usual IDE, Docker and browser open. | 1–2 | 15 tok/s or more and prefill of 100 tok/s or more: the product promise exists on stock llama.cpp. | Under 10 tok/s, or unusable under load: a Mac-with-apps gap exists. |
| K2 | Build colibrì `dev` with `METAL=1`, same GGUF via `coli import --mode link`, same prompts. | 1–2 | 15 tok/s or more: the incumbent has closed the Apple gap. | Under 10 tok/s or unstable on 24 GB with apps open. |
| K3 | Stock llama.cpp master: plain mmap; `-cmoe --moe-cache-mib N`; `scripts/moe-cache-tune.py`. | 2–3 | Stock master within 30% of the gate: wait for the disk tier, build nothing. | Far below the gate: confirms a disk tier is needed (which #23440 supplies). |
| K4 | Build the #23440 branch; `--moe-cache-mib 5674 --moe-cache-disk -ngl all`; decode, 4K and 16K prefill, `phys_footprint`, with 8 GB of competing load and after `sudo purge`. | 3–6 | 15 tok/s or more and usable prefill: the pager is someone else's finished work. | Decode holds but prefill collapses (under 30 tok/s at 4K): prefill under paging is the one open engineering problem. |
| K5 | The owner asks, in their own words, in #23440 whether a Mac-only contributor is useful for the generic disk tier. | 1 | "No" (already the maintainer's answer on 2026-11-15): the upstream path is closed. | An invitation with a concrete task. |
| K6 | Parity: temperature 0, 512 tokens, 20 prompts, paged against resident on the same build of each engine. | 2–4 | Any engine below 100% identical: the "identical output" gate must be replaced by a tolerance. | All identical: byte identity is a usable gate. |
| K7 | Publish the K1–K6 numbers as a short, reproducible write-up. | 2–4 | No interest: an engine launched into the same channels would get less. | Maintainers of two or more engines engage or cite it: alternative A has an audience. |

K1–K4 together cost about one to two working days and decide whether any engine work is
justified. The proposal's own Phase 0 budgets one to two weeks to learn less.

## 6. Facts checked

| Claim | Check | Result |
|---|---|---|
| colibrì: 53,545 stars, 6,481 forks, 151 open issues, 682 issues, 2,318 PRs | `gh api repos/JustVugg/colibri`; `gh api search/issues` | Confirmed (53,547 stars at check). |
| colibrì: one author with 3,666 commits; next four 264, 177, 156, 103 | `gh api repos/JustVugg/colibri/contributors` | Confirmed. |
| colibrì's stars are organic | Stargazer timeline API; forks, release downloads, PR and issue authorship | Timeline unverifiable (404 for every repo tried). Proxies consistent with organic growth. |
| colibrì on Apple Silicon: "8.6–9.2 tok/s … on an 8 GB M1 Air" is the state of the art | Issue #2921, comment of 2026-11-22 | Outdated: 16.4–17.3 tok/s on an M5 Air 16 GB on the dev Metal build. |
| llama.cpp RFC #23324: figures as quoted; "7 upvotes, 5 comments, not merged" | `gh api graphql` on discussion 23324 | Figures confirmed; the 16-slot row (15.7 tok/s at about 7.8 GiB) was omitted. Still open, last updated 2026-09-21. |
| "Whether the llama.cpp RFC moved after May 2026" (not checked) | PR search in `ggml-org/llama.cpp` | It moved a great deal: #29887 merged 2026-10-07; #23440 rewritten 2026-11-14; ten or more related PRs open. |
| "Whether the llama.cpp PoC code is public" (unknown) | PR #23440 | Public as an open PR against current master; not built here. |
| Edge0: MLX backend, "preview", 20.4 tok/s in 2.9 GiB on a Mac mini M4 Pro | Edge0 README, `docs/legacy-models.md` | Outdated. GGML-based engine since 2026-11-04; repository figure 24.8–24.9 tok/s at 3.43 GiB on an M5 16 GiB. The paper figure was not re-read. |
| Strata: one model, Apple Silicon, 14.8 tok/s on a 32 GB MacBook M5 | Strata README, `docs/MAC.md`, `docs/DETAILS.md` | Wrong description. Figure not found; nearest is 14.1 tok/s (Q2_0) on an M4 mini 32 GB. "Streaming is measured at 32 GB only." |
| Hugging Face Transformers `experts_offload`, 13.9 tok/s | PR, issue and code search in `huggingface/transformers` | Not found under that name. Unverifiable; treat as unconfirmed. |
| Ollama, LM Studio, MLX ship or plan expert offload (not checked) | PR and issue search in `ollama/ollama`, `ml-explore/mlx-lm`, `lmstudio-ai` | No expert paging found in Ollama or mlx-lm. mlx-lm has an open feature request (#1438, 2026-06-27) with a community implementation. LM Studio exposes llama.cpp MoE offload switches. |
| Qwen3.6-35B-A3B is about 23 GB | colibrì #2921; BigMoeOnEdge docs; PR #23440 comment | 20.7 GiB (Q4_K_M) to 22.1 GB (UD-Q4_K_M); 40 layers, 256 experts, 8 used per token. Consistent. |
| "Four other entrants" (01-roles §1) | Repository metadata | At least ten: Strata, ds4, Edge0, BigMoeOnEdge, flash-moe, Lucebox, KTransformers, TinyGiant, tinyserve, plus upstream. |
| Expert usage is concentrated enough for shipped hot-set profiles | PR #27861; mlx-lm #1438; TinyGiant README | Contested to negative for static profiles; temporal locality (plain LRU) is what works. |
| Unmodified llama.cpp + mmap is enough on a Mac | TinyGiant bake-off; Strata `docs/MAC.md` | Refuted: 1.06 and 6.3 tok/s against 2.68 and 14.1 for streamers on the same machines. |
| A pager is "a small patch that could go upstream" | PR sizes; maintainer comments; `AGENTS.md` | Refuted (RED-5). |

## 7. Changes to the proposal

### 7.1 Alternatives, ranked against the proposal

1. **A — An independent benchmark and parity harness (TypeScript).** Drive every engine through
   its OpenAI-compatible endpoint; publish "tok/s at X GB" with one memory definition, decode,
   prefill, an agent session and a parity score, with raw data and commands. Every comparison
   today is self-reported ("they show orders of magnitude rather than a ranking", BigMoeOnEdge
   `docs/comparison.md`), memory metrics are not comparable, and correctness defects are
   documented in colibrì. It uses the owner's main skill, needs no C++ ownership, and its
   limits (one Mac, 84 GB disk) narrow it without invalidating it. Risk: referees earn
   citations more than stars.
2. **B — A planner and launcher over stock engines.** `plan --mem 8G` and `run` choose the engine
   (llama.cpp, BigMoeOnEdge, colibrì), model, quant and flags from A's measurements, including
   the answer "a resident model is faster", and proxy one API. No fork. Built on A, it is the
   proposal's component 3 without components 1 and 2. Risk: `--auto` and `moe-cache-tune.py`
   already plan within a single engine.
3. **C — Contribute to an existing project.** M5 24 GB benchmark rows, macOS packaging and
   notarisation for BigMoeOnEdge (its `.dmg` is "not notarised yet"), reproducible bug reports.
   Lowest cost; reputation accrues to someone else's name, and the owner must write the posts
   personally where a project's policy requires it.
4. **D — Wait eight weeks and re-check.** If the upstream disk tier and colibrì's Metal engines
   ship, the question answers itself at no cost.
5. **The proposal as written** — a llama.cpp fork with its own pager and learned placement.
6. **E — A new engine from scratch.** Worse than the proposal on every axis examined.

A, then B on top of it, uses the same effort and leaves a usable result even if every engine
converges.

### 7.2 Edits to baseline §4

- **Positioning.** Replace "30–125B MoE models on Macs with 8–32 GB at 15 tok/s or more" with
  "20–25 GB MoE GGUFs on a 16–24 GB Mac; the number is whatever the measurement shows". State
  that 125B at 15 tok/s on 8–24 GB is not reached by any published engine.
- **"Do not write a new engine."** Extend it to "do not fork one either": use llama.cpp's
  server binary or public API unmodified.
- **Component 1.** Delete the expert pager. Replace with engine adapters.
- **Component 2.** Delete shipped hot-expert profiles and the prerouter.
- **Component 3.** Keep, as a planner and launcher over existing engines. Drop "pool shrinking
  under memory pressure" unless an engine exposes it.
- **Component 4.** Promote to the first deliverable. Define memory (`phys_footprint`, cache
  state, competing load), the scenarios (256-token decode, 4K and 16K prefill, deep-context
  decode) and parity (byte identity where the path allows, a stated tolerance elsewhere).
- **Phase 0.** Replace with K1–K6, two working days. Decision rule: if any existing engine
  reaches 15 tok/s decode and 100 tok/s prefill at 8 GB of footprint under load on the owner's
  machine, no engine work is started.
- **Phase 3.** Remove until a GPU machine exists.
- **Risks.** Replace "commoditisation if llama.cpp merges paging" with "llama.cpp has merged
  the cache and has the disk tier in review". Add: upstream AI policy; single test machine;
  free disk below one 125B model plus working space.

## 8. MVP feature candidates

For the re-scoped project (alternatives A and B). Effort in Opus 5.5 hours.

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| RED-F1 | Benchmark runner over OpenAI-compatible endpoints: decode, prefill, time to first token | One comparable number per engine | M | Low | Must |
| RED-F2 | Memory accounting: `phys_footprint` sampling, purged cache, fixed competing load | "At X GB" means the same thing for every engine | M | Medium: needs `sudo purge`; method must be defended | Must |
| RED-F3 | Parity harness: temperature-0 agreement length, top-1 agreement and KL against the resident run | Shows which engines change the output | M | Medium: logits are not exposed by every server | Must |
| RED-F4 | Adapters: llama.cpp master, BigMoeOnEdge, colibrì | Covers the three most relevant engines on a Mac | M | Medium: build steps differ and change | Must |
| RED-F5 | Published results with raw JSON and exact commands | Reproducibility; the citable artefact | S | Low | Must |
| RED-F6 | Agent-session scenario: long prefill, deep-context decode | Matches the coding-agent use case the baseline names | M | Low | Should |
| RED-F7 | `plan --mem N`: engine, model, quant and flags from measured data, including "use a resident model" | The proposal's promise, without an engine | L | Medium: thin over `--auto` | Should |
| RED-F8 | Adapters: Edge0, Strata | Completes the Mac field | M | Medium: own model formats, large downloads | Could |
| RED-F9 | `run`: start the chosen engine and proxy OpenAI- and Anthropic-style APIs | One entry point | L | Medium | Could |
| RED-F10 | Own expert pager in a llama.cpp fork | Only if K1–K4 all fail on the owner's machine | XL | High | Could |

## 9. Questions

**For the owner**

1. What does "we must build a competing product" need to achieve in six months, in a number:
   stars, users, a tool you use daily, or revenue? The ranking in 7.1 depends on it.
2. Does a benchmark, a planner over existing engines, or a contribution to an existing project
   count as satisfying that instruction, or must it be an engine?
3. Is there any budget for a second machine (a 16 GB Mac or a used 8 GB GPU box) or an external
   SSD? Without one, Phase 3 and the 125B range cannot be tested.
4. Are you prepared to write upstream posts yourself and to explain C++ changes without
   assistance, as llama.cpp's policy requires?

**For other roles**

- **INF:** On an M5 24 GB with about 8 GB actually free, what do stock llama.cpp master,
  PR #23440 and BigMoeOnEdge reach on decode and on a 16K prefill? Is any engine gap left that
  justifies owning native code?
- **GTM / PRD:** Which user is not served today by BigMoeOnEdge, Strata's Mac build and
  colibrì's dev Metal engines, and what would make a late entrant differ from the projects that
  stayed under 1,200 stars with the same pitch?
- **MLR:** Is there any measurement where a shipped hot-set profile beats plain LRU by more
  than about 10% on decode, given PR #27861, mlx-lm #1438 and TinyGiant's 8%?
- **QA:** Can byte identity at temperature 0 be a gate across execution paths, and if not,
  which tolerance is defensible?
- **REL:** At the current pace of the MoE code path upstream, how many session hours per week
  does a fork cost to keep in step?
- **SEC:** Does the implementation model (autonomous sessions) conflict with the contribution
  policies of the projects named in alternative C?
