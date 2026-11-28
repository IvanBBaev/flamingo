# 02 — Senior Inference Systems Engineer (INF)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Scope of this review: whether the physics of Apple Silicon allows the promised speed, and whether
expert paging can live as a maintainable patch on llama.cpp. Upstream state was checked against a
shallow clone of `ggml-org/llama.cpp` at `b671865c7b` (2026-11-26) and against GitHub via read-only
`gh` queries on 2026-11-28. Nothing was built, downloaded or run. All arithmetic below is mine and is
marked as derivation; measured numbers are third-party and cited.

## 1. Verdict

**NO-GO for the proposal as written (a llama.cpp fork whose core value is an expert pager for
30–125B MoE). Score: 3/10.** The physics is fine for 30–35B-A3B models at short context
(15 tok/s within ~8 GB is plausible and has already been shown on an M3 Pro by the RFC author), but it
is not fine for ~100–125B models, and prefill at 8K–32K is unsolved in every existing disk-paging
implementation. More decisively, the engine is being commoditised upstream right now: llama.cpp
merged a device-side MoE cache in October–November 2026 and the RFC author opened a disk-backed tier
PR (#33248) on 2026-11-28 at the maintainer's request, so any Ollama/LM Studio build will inherit the
feature for free. A reworked proposal (thin control plane over unmodified upstream, scope 30–35B-A3B,
upstream contributions instead of a fork) would be a CONDITIONAL GO; the conditions are in §5.

## 2. What is strong

- **The core mechanism is sound and proven on Apple hardware.** The PoC in PR #23440 on an M3 Pro
  36 GB runs Qwen3-30B-A3B-Q6_K at 30.0 tok/s with 9.4 GiB RSS and 25.9 tok/s at 7.1 GiB, against
  41.9 tok/s at 23.6 GiB for vanilla (https://github.com/ggml-org/llama.cpp/pull/23440). That is
  above the 15 tok/s target at below 8 GB, on an older chip.
- **llama.cpp's MoE path is well suited to paging.** Routed experts are stacked 3D tensors
  `blk.%d.ffn_{gate,up,down}_exps` (src/llama-arch.cpp:566–569) consumed by a single
  `ggml_mul_mat_id` op (src/llama-arch.cpp:1216–1219; src/llama-graph.cpp:1935–1936). Each expert is
  one contiguous `nb[2]` slice of whole rows, so quant-block alignment per expert is automatic and a
  pager can redirect IDs to slots without touching kernels. Upstream already does exactly this via
  `moe_cache->get_experts(w)` inside `build_lora_mm_id`.
- **Temporal locality is real.** Upstream measurements: ClassLRU hit rate 87.6% vs Belady 93.8%
  (PR #31233); LRU-128 ~81% on a 2026 flash model (PR #27861). A small hot cache works.
- **The correctness gate (identical temp-0 output vs unmodified llama.cpp) is the right gate** and
  is achievable because the paging path leaves `MUL_MAT_ID` numerics unchanged.
- **The target model class got better for this idea.** Qwen3.6-35B-A3B has 256 experts of
  3×2048×512 params (~1.9 MB at Q4) and only 10 of 40 layers with full attention (HF config.json),
  so both the per-token expert bytes (~0.6 GB at Q4) and the KV cache (~20 KiB/token) are small.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| INF-1 | P0 | The engine is being upstreamed; a fork competes with its own base. Device-side MoE cache is merged; a disk-backed host tier is an open PR by the RFC author, requested by the maintainer. Ollama/LM Studio will inherit it. | PR #29887 merged 2026-10-07 (`src/llama-moe-cache.{h,cpp}`, 70+984 lines, docs/moe-cache.md); follow-ups #30112, #30637, #31233, #30966, #32157, #33133; PR #33248 opened 2026-11-28 (+605 −31, `--moe-cache-host-mib`); am17an on #23440 2026-11-14: "I'm looking for a generic NVMe/SSD disk solution which fits neatly with moe-cache". | Drop the fork. Build on upstream binaries; differentiate above the engine (budgeting, tuning, UX, verification). Contribute Metal-specific gaps upstream. | — | CONFIRMED |
| INF-2 | P0 | "30–125B at ≥15 tok/s within 8 GB" is physically impossible at the top end. Derivation: a ~106B-A12B model at Q4 touches ~5 GB of routed weights per token; 15 tok/s needs ~75 GB/s of expert accesses; even at 90% hit that is ≥7.5 GB/s from SSD, above the M5 base SSD (~6.3 GB/s sequential, less for ~MB random reads). | My arithmetic from GLM-4.5-Air config; M5 SSD: Max Tech/TechRadar ~6.3 GB/s on 14" M5 24 GB 1 TB; Windows impl. in #23324 thread reached 0.75 t/s on GLM-4.5-Air; SwiftLM README 5.91 tok/s on 122B with ~10 GB on a 64 GB Mac. | Cut promise to 30–35B-A3B class for 8 GB; state larger models as "runs, slowly" with measured numbers, or exclude. | S | CONFIRMED (physics), PLAUSIBLE (random-read rate) |
| INF-3 | P1 | Prefill at 4K–32K is unsolved by every disk-paging path. Upstream moe-cache only serves batches ≤32 tokens (`max_batch = 32`, src/llama-moe-cache.cpp:369; larger batches fall back, :698). #23440 requires the cache to hold all distinct experts of one ubatch. A 512-token ubatch touches ~all experts per layer, so naive prefill re-reads ~17–24 GB per ubatch (derivation); 32K = 64 ubatches ≈ 1.1–1.5 TB ≈ minutes. | Code lines cited; PR #23440 limits list; PR #25294 "Wave-Partitioned Prefill" exists only in an unmerged PR (open since 2026-07-04, 34 comments, repeated rebases). | Design prefill as layer-streamed large-ubatch (2048–4096) with a separate double-buffered staging pool (~720 MB at Q4 for Qwen3-30B-A3B, derivation) that never evicts the decode hot set. Gate on TTFT, not only decode tok/s. | L | CONFIRMED (limits), PLAUSIBLE (design cost) |
| INF-4 | P1 | "Within 8 GB" is undefined and the PoC numbers understate real footprint. RSS excludes the OS file cache filled by `pread` (no `F_NOCACHE`/`madvise` in the #23440 diff); Metal residency sets wire buffers (ggml-metal-device.m:934–1000); KV for Qwen3-30B-A3B f16 is 96 KiB/token → 3 GiB at 32K (derivation); dense weights ~1 GB; compute buffers on top. | grep of PR diff; Metal source lines; HF config.json; issue #29465 (Metal counts CPU-resident mmap tensors against the GPU working set, OOM). A tester on #25294 had to add `F_NOCACHE` on macOS and hit Metal OOM at a 30 GB cache. | Define the budget as `phys_footprint` of the process + wired memory + file cache attributable to the model file, measured at the stated context. Use `F_NOCACHE` for expert reads. Publish the budget table per model and context. | M | CONFIRMED |
| INF-5 | P1 | Fork churn is beyond a solo TS developer. ~34 commits/day to master; the exact files a pager touches change weekly. The PoC branch fell 477 commits behind in ~2 weeks. | 236 commits 2026-11-19..26; since 2026-08-28: llama-graph.cpp 83, llama-model.cpp ≥100, llama-context.cpp 77, ggml-metal-ops.cpp 44, ggml-metal-device.m 41 (`gh api` commit lists); `compare master...moe-expert-residency`: merge base 2026-11-13, 477 behind on 2026-11-28. | No fork. If any C++ is needed, it goes upstream or stays out of tree behind public APIs. | — | CONFIRMED |
| INF-6 | P1 | "Small patch that could go upstream" underestimates both size and process. The specialised Metal patch is +824/−69 across 24 files (loader, graph, context, Metal ops, new kernel); the generic disk tier is +605/−31 across 16. llama.cpp policy bans AI-written PR descriptions and discussion replies, and limits new contributors to one open PR; an earlier version of the same idea was closed as "[AI Policy Violation]". | `compare` API diffstat for #23440; PR #33248 diffstat; CONTRIBUTING.md lines 9–39 ("strictly prohibited to use AI to write your posts for you"); PR #23238 closed by am17an 2026-05-18. | Upstream work must be human-written in its communication and owned line by line by the owner; autonomous Opus sessions can draft code, not PR text. Plan for one PR at a time. | — | CONFIRMED |
| INF-7 | P1 | Metal has a fixed per-MoE-layer synchronisation cost even at 100% hit, so paging never reaches vanilla speed, and the generic (upstream-acceptable) design is markedly slower than the Metal-specialised one. | #23440: 41.9 → 33.1 t/s with an 11 GiB cache (near full); #23238: 128-slot run 40.4 → 20.3 t/s with zero reads; #33248 author: generic tier 18.4–19.0 t/s at 10–13.6 GiB vs ~30 t/s at 9.4 GiB for #23440, "presumably due to the synchronization overhead". Maintainer declined the Metal-only path ("If you have a macbook I don't think it'll be helpful", 2026-11-15). | Treat the Metal fast path as the one place a contribution adds real value; budget measurement of the sync cost in Phase 0. Expect ~18–20 tok/s on upstream generic path on M3 Pro at ~10 GiB; re-measure on M5. | L | CONFIRMED |
| INF-8 | P1 | Learned static placement / "profiles" is a weak differentiator: several models show no exploitable static skew; temporal (LRU-class) locality dominates and is already upstream. Sparsity is model-dependent. | #27861: "No exploitable static skew… static pinning is a dead end"; #28545: 98.6% of slots active in ~1.3k tokens; #23324 thread: calibrated pinning 42% hit vs oracle 88% on M1 Air; DS4 "more uniformly distributed". Upstream ships `scripts/moe-cache-tune.py` and MCT1 traces. | Demote profiles/prerouter to research; ship tuning of upstream cache size per model and workload instead. | — | CONFIRMED |
| INF-9 | P2 | The Phase 0 gate is too loose: "~20 GB MoE, ≥15 tok/s, 8 GB" with no context length, prompt length, TTFT, thermal state or memory-pressure condition. A MacBook Pro with fans and nothing else open is not the target user's state. | Baseline §4 Phase 0; AiiStream post: 15.0 tok/s controlled vs 11.8 with other apps open on M5 Air 16 GB. | Gate on M5 24 GB: decode ≥15 tok/s at 8K context, TTFT for 8K and 32K prompts, 10-minute sustained run, footprint per INF-4, with a 12 GB background load. | S | CONFIRMED (gate text), PLAUSIBLE (AiiStream numbers, self-reported) |
| INF-10 | P2 | MLX-based competitors already claim the headline. AiiStream Q3.6 (Apache-2.0) claims Qwen3.6-35B-A3B at 15.0 tok/s on a 16 GB M5 Air with ~1.7 GB MLX memory, byte-identical to mlx_lm; SwiftLM has `--stream-experts`; mlx-flash on PyPI. No native mlx-lm feature found. | https://discuss.huggingface.co/t/running-qwen3-6-35b-a3b-on-a-8-16-gb-mac-at-15-token-s/182775; SwiftLM README via search. | Benchmark against these, not only against vanilla llama.cpp. Positioning "first to 15 tok/s in 8 GB" is not available. | S | PLAUSIBLE |
| INF-11 | P2 | Wired memory is not swappable or compressible on macOS; a large expert cache on an 8–16 GB machine starves the rest of the system and can fail under pressure, which a benchmark will not show. | Residency sets in ggml-metal-device.m:934–1000 with 3-minute keep-alive; #23324 notes on wired memory; Windows impl.: pinning ≥24 GiB on 32 GB collapsed to 0.12 t/s. | Control plane must watch memory pressure and resize/restart the cache; default cache well below free RAM. | M | CONFIRMED (mechanism), PLAUSIBLE (failure frequency) |
| INF-12 | P3 | Edge0/Strata numbers in the baseline are not comparable: headline figures are on RTX 5090 D / M2 Ultra, low-memory mode needs a static expert profile, and no swap-free macOS 8 GB result is published. | Edge0 README (fetched 2026-11-28). | Remove from comparisons or cite as "different hardware class". | S | PLAUSIBLE |

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| RFC #23324 exists, PoC, 7 upvotes, 5 comments, not merged | `gh api graphql` on discussion 23324 | Confirmed as stated, but stale: the work moved to PR #23440 (open) and PR #33248 (open, 2026-11-28); upstream moe-cache merged since. |
| RFC numbers: 38.1 tok/s at 27.2 GiB vanilla; 27.5 @ 16.1; 22.1 @ 10.6; 12 @ 6.3 GiB (M3 Pro, Q6_K) | Discussion body | Confirmed for the May PoC. Superseded by #23440 (2026-11-14): 41.9 @ 23.6, 30.0 @ 9.4, 25.9 @ 7.1, 15.7 @ 4.3 GiB. |
| PoC diff applies to current master | `compare master...kisasexypantera94:llama.cpp:moe-expert-residency` | Clean feature diff +824/−69, 24 files, merge base 2026-11-13, 477 commits behind on 2026-11-28. Fork PR #2 diff (+758k) is an artefact of a stale fork master. |
| Expert pager is "a small patch" | Diffstats of #23440 and #33248 | 600–900 lines across loader, graph, context, Metal ops and a new kernel. Not small by llama.cpp review standards. |
| llama.cpp stores experts as 3D stacked tensors, MUL_MAT_ID | src/llama-arch.cpp:566–569, 1216–1219; src/llama-graph.cpp:1935–1936, 2475 | Confirmed. |
| Unmodified llama.cpp mmap streams experts on macOS | ggml-metal-device.m:2286, 2313 (`newBufferWithBytesNoCopy`, shared storage); residency sets :934–1000 | Mechanism confirmed; on Metal, mapped buffers are wired before command execution, so "let the OS page" degrades badly once the model exceeds RAM (#23324 author; #29465). Not benchmarked here. |
| Upstream moe-cache covers Metal disk offload | src/llama-moe-cache.cpp:313–316, 369, 425, 698 | No. It caches only host-weight layers, ≤32-token batches; disk tier is in unmerged #33248. |
| Qwen3-30B-A3B config | HF config.json | 48 layers, hidden 2048, 128 experts, top-8, moe_ff 768, 4 KV heads × 128. |
| Qwen3.6-35B-A3B config | HF config.json | 40 layers, hidden 2048, 256 experts, top-8, moe_ff 512 + shared 512, 2 KV heads × 256, 10 full-attention layers, vocab 248320. |
| M5 MacBook Pro SSD bandwidth | TechRadar/9to5mac/Techspot citing Max Tech | ~6.3 GB/s sequential read on 14" M5 base; M5 Pro/Max claimed up to 14.5 GB/s. Random ~MB read at low queue depth: unverified. |
| Ollama / LM Studio / MLX ship expert offload | Web search, gh search | Not found as a shipped feature in Ollama or mlx-lm; third-party MLX projects (AiiStream, SwiftLM, mlx-flash) claim it. LM Studio: unverified. Both Ollama and LM Studio track llama.cpp and will inherit upstream moe-cache. |
| Edge0 / Strata / HF experts_offload numbers | Edge0 README; others not re-fetched | Edge0 numbers are RTX/M2 Ultra class, not 8 GB Macs. Strata and HF experts_offload: unverifiable in this review. |
| llama.cpp accepts AI-assisted contributions | CONTRIBUTING.md lines 9–39 | Code yes, with full responsibility and disclosure; AI-written PR text and discussion replies prohibited; one open PR for new contributors. |

Derivations used above (my arithmetic; Q4_K_M taken as ~4.5–5 bits/weight, Q6_K as 6.56):

- Qwen3-30B-A3B: one expert = 3 × 2048 × 768 = 4.72M params ≈ 2.7–2.9 MB (Q4) / 3.9 MB (Q6).
  Per token 48 layers × 8 experts = 384 experts ≈ 1.0–1.1 GB (Q4) / 1.5 GB (Q6) of routed bytes.
  All 6144 routed experts ≈ 17 GB (Q4) / 24 GB (Q6); non-expert weights ≈ 1 GB.
- At 15 tok/s the decode loop touches ~16 GB/s of expert bytes (Q4). At a 90% hit rate, ~1.6 GB/s
  must come from SSD as ~2.7 MB random reads, i.e. ~0.8 misses per layer inside a ~1.4 ms per-layer
  budget (66 ms / 48). This is within an M5 SSD's reach only if reads overlap compute; it is the
  same regime the M3 Pro PoC already demonstrates.
- Qwen3.6-35B-A3B: one expert = 3 × 2048 × 512 = 3.15M params ≈ 1.9 MB (Q4); per token 40 × 8 =
  320 experts ≈ 0.6 GB; KV ≈ 10 layers × 2 × 256 × 2 heads × 2 bytes = 20 KiB/token → ~640 MiB at
  32K plus fixed linear-attention state. This is the most favourable target in the class.
- Qwen3-30B-A3B KV (f16): 48 × 2 × 4 × 128 × 2 bytes = 96 KiB/token → 768 MiB at 8K, 3 GiB at 32K.
  At 32K the KV alone takes over a third of an 8 GB budget.
- Prefill: at ubatch 4096 a 32K prompt is 8 passes over ~17 GB ≈ 137 GB of reads ≈ 23 s at 6 GB/s,
  overlappable with compute only with a layer-streamed design; at ubatch 512 it is ~1.1 TB.

## 5. Changes to the proposal

Concrete edits to baseline §4:

1. **Positioning.** Replace "30–125B MoE on 8–32 GB Macs at ≥15 tok/s" with "30–35B-A3B-class MoE
   (Qwen3-30B-A3B, Qwen3.6-35B-A3B) at ≥15 tok/s decode within a stated, measured memory budget on
   16–24 GB Macs; larger MoE runs with honest, measured, slower numbers". Drop 125B. Treat 8 GB Macs
   as best-effort: 8 GB total RAM leaves too little for an 8 GB process budget.
2. **Vehicle.** Remove "fork of llama.cpp". Component (1) becomes "use upstream `llama-server` with
   `--moe-cache-mib` / `--moe-cache-host-mib` (once #33248 lands), pinned to a tested release tag".
   Any C++ goes upstream as separate, human-communicated PRs: macOS `F_NOCACHE` for expert reads,
   Metal-side ID readback / event wait (the #23440 fast path, if the maintainer can be persuaded with
   M5 data), layer-streamed prefill. Until merged, flamingo must work without them.
3. **Component (2), learned placement / prerouter.** Move to "research, not MVP". MVP tuning is
   choosing cache sizes and split from routing traces (upstream MCT1 format and tune script).
4. **Component (3), control plane.** Becomes the product: memory-budget planner that maps
   `--mem 8G` to concrete flags, context size and KV type; footprint monitor; memory-pressure
   response; model download and verification; benchmark harness. TypeScript is a good fit here.
5. **Component (4), correctness gate.** Keep; extend to compare logits (top-k and max abs diff) at
   temp 0 over a fixed prompt set, not only text identity, and run per upstream release bump.
6. **Definition of the budget.** Add: "memory = process `phys_footprint` + wired Metal residency +
   model-file page cache, measured at the advertised context length (8K and 32K), with KV included".
7. **Phase 0.** Re-scope to 3–5 days, measure-only, no new C++: on the M5 24 GB, run upstream master
   plus #33248 (and #23440 for comparison) on Qwen3.6-35B-A3B Q4 and Qwen3-30B-A3B Q4/Q6. Report
   decode tok/s at 8K context, TTFT at 8K and 32K, sustained 10-minute rate, footprint per item 6,
   with and without a 12 GB background load. Go only if the upstream path reaches ≥15 tok/s within
   8 GB at 8K context and TTFT at 8K ≤ 60 s. If only #23440 passes, the product depends on an
   unmerged patch: that is a NO-GO for a fork and a GO only for an upstream campaign.
8. **Competitors.** Add AiiStream Q3.6, SwiftLM, mlx-flash and upstream llama.cpp itself (via
   Ollama/LM Studio) to the comparison set; remove "first" claims.

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| F-1 | Memory-budget planner: `--mem 8G` → cache MiB, context, KV type, ubatch, from model config and measured profile | One honest number instead of a dozen flags | M | Upstream flag churn | Must |
| F-2 | Reproducible benchmark harness: decode, TTFT at 8K/32K, sustained rate, footprint incl. page cache and wired memory | Trustworthy "tok/s at X GB" claims; Phase 0 and regression tool | M | Measurement noise, thermals | Must |
| F-3 | Live footprint monitor and memory-pressure response (shrink cache or restart before swap/OOM) | Machine stays usable while the model runs | M | macOS APIs for wired/footprint are awkward | Must |
| F-4 | Correctness gate vs vanilla llama.cpp (temp-0 tokens and logits) per pinned upstream release | Confidence that paging changes speed, not output | S | Non-determinism across Metal kernels | Must |
| F-5 | Pinned, packaged upstream `llama-server` via Homebrew with tested release tags | One install, no Python | S | Upstream breaking changes | Should |
| F-6 | Per-model tuning from routing traces (MCT1) for a user's workload | Better hit rate for coding vs chat | M | Gains may be small (INF-8) | Should |
| F-7 | Upstream PR: `F_NOCACHE` / no-cache reads for expert loads on macOS | Removes hidden page-cache footprint | S | Review latency, policy | Should |
| F-8 | Upstream PR: Metal fast path for cache misses (event wait, ID readback) | ~30 vs ~19 tok/s at ~10 GiB on M3 Pro data | XL | Maintainer declined once | Could |
| F-9 | Layer-streamed large-ubatch prefill with separate staging pool | Usable TTFT at 32K | XL | Overlaps unmerged #25294; deep C++ | Could |

## 7. Questions

To the owner:

1. Is a control plane over upstream llama.cpp (no own engine) still a product you want to build?
   If the answer is only "yes with my own engine", this review's verdict stays NO-GO.
2. Which Macs define the target: 16 GB and up, or truly 8 GB machines? The latter changes the model
   list and probably rules out 32K context.
3. Are you prepared to write upstream PR descriptions and review replies yourself, by hand, under
   llama.cpp's AI policy?

To other roles:

4. ML/research role: for coding workloads at 8K–32K context, what hit rate does an upstream ClassLRU
   cache reach on Qwen3.6-35B-A3B at a ~5–6 GB expert budget? This decides whether 15 tok/s holds on
   the upstream generic path.
5. Product/GTM role: once Ollama and LM Studio ship upstream moe-cache with a disk tier, what does a
   user gain from flamingo that a "memory limit" toggle in those apps would not give?
6. Platform/macOS role: which API gives a reliable, user-explainable per-process memory number that
   includes wired Metal memory and attributable file cache?
