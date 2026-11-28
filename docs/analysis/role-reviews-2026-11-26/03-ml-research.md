# 03 — Senior ML Research Engineer (MLR)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Checks were run live on 2026-11-27/28 with the HF API, `gh` (read-only), arXiv and a read-only
colibrì clone at `e479104`. Scratch scripts (`conc.py`, `share.py`, `cfgx.py`) live in the
session scratchpad. They were run with `python3 -I` on public data only.

## 1. Verdict

**CONDITIONAL GO — 5/10.** Expert usage is skewed enough for exact paging plus a hot set plus
an LRU to pay off on fine-grained 30–35B MoE models. It is not skewed or stable enough to be a
moat: shipped profiles lose about 12–30 points of coverage on unseen workloads, and user-adapted
profiles overfit badly. The Edge0-style prerouter in the roadmap is an approximation that
changes the model and contradicts the "output unchanged" promise, and the 125B target does not
fit the 8 GB physics. Conditions:

- drop the prerouter, or move it to a separately labelled approximate tier;
- narrow the target to A3B-class fine-grained models at 8 GB (80B only at 16 GB or more, and
  below 15 tok/s);
- prove in Phase 0 that paged Q4 beats the same model at a resident IQ3 quant and a dense 9B
  on coding and reasoning;
- treat placement as a commodity: upstream llama.cpp already merged a MoE expert cache, and has
  open PRs for Metal disk paging and for profile prefilling.

## 2. What is strong

- **The quality gap that justifies paging is real for coding and reasoning.** Qwen3.6-35B-A3B
  against the dense Qwen3.5-9B, both from the vendor cards (re-fetched live):
  - LiveCodeBench v6: 80.4 vs 65.6
  - GPQA: 86.0 vs 81.7
  - MMLU-Pro: 85.2 vs 82.5
  - The same holds within the Gemma 4 family, 26B-A4B against the 12B: AIME 2026 88.3 vs 77.5,
    LiveCodeBench 77.1 vs 72.0, MMLU-Pro 82.6 vs 77.2.
- **Paging that only changes placement is exact by construction.** The router runs unchanged,
  and only the location of an expert's bytes moves. colibrì states the same rule ("placement
  only ever decides speed"), and the llama.cpp Metal PR #23440 implements it: the selected IDs
  are remapped to slots and `MUL_MAT_ID` then "runs as is".
- **Fine-grained models with small experts exist and dominate 2026 releases.**
  - Qwen3.6-35B-A3B: 256 experts × about 1.9 MB at Q4_K_M, 8 active plus 1 shared.
  - Qwen3-Coder-Next 80B: 512 × about 1.9 MB, 10 plus 1.
  - Gemma-4-26B-A4B: 128 × about 3.3 MB, top-8.
  - All three are Apache-2.0 and ship GGUF builds from unsloth, bartowski and ggml-org, with
    0.2–4.6 M downloads each.
  - Small experts mean a miss costs little. That is the right shape for paging.
- **Routing is moderately concentrated on the Qwen 256/512-expert family.**
  - colibrì's shipped Qwen3.6 profile covers 56.6% of selections with 23% of experts pinned,
    and 80.5% with 46% (`docs/tuning.md:239-245`). That is coverage on the history the profile
    was built from.
  - Coverage is a lower bound on the hit rate, because the LRU serves part of the rest
    (`docs/tuning.md:252`).
- **Exact next-layer lookahead works without training.** colibrì measures that applying layer
  L+1's router to layer L's post-attention state recalls 71.6% of the true top-8 on GLM-5.2,
  against 41.3% for reusing the last token's experts (`docs/tuning.md:259-262`). This is a
  prefetch hint with demand-read fallback, so it is exact.
- **Profiles are small and contain no text.** colibrì's `.coli_usage` files hold only
  per-(layer, expert) counts: 96 KB for Qwen3.6 and 219 KB for Qwen3.8
  (`c/profiles/*.coli_usage`, 10,131 and 23,080 lines).

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| MLR-1 | P0 | The Edge0-style prerouter is **not exact**. It replaces the router, halves K and needs a recovery LoRA, so it changes the model and cannot ship under "output unchanged". Its measured speed comes mostly from K=4 and streaming, not from prediction: on the 24 GB Mac the prerouter adds 0.5 tok/s. | arXiv 2609.18063: "The prediction is consumed as the routing itself: the staged expert set and the routed set are identical by construction". The 35B was released "at K=4 rather than the base model's K=8". Recovery LoRA r=16; "distillation-only checkpoints with student routing produce repetitive, collapsed text". Table 2: average 79.2 vs 83.2 for fp16 Qwen3.6, AIME 86.6 vs 92.7. "Disabling the prerouter on the 35B tier measures 19.9 tok/s" vs 20.4. | Remove the prerouter from components 2 and 3. If kept at all, make it a separate opt-in "approximate tier" with its own quality table and never in the parity gate. In Phase 0, compare against Edge0 only with a quality column next to tok/s. | S | CONFIRMED |
| MLR-2 | P0 | **Upstream has started to commoditise the pager and the profiles.** A GPU MoE expert cache (SLRU) is merged. A Metal disk-paging PR, a disk-backed host cache and offline-profile prefilling are open PRs. Components 1 and 2 are therefore not a durable differentiator. | `gh api repos/ggml-org/llama.cpp/commits?path=src/llama-moe-cache.cpp`: `d6cf9acb 2026-10-07 "llama : add a GPU cache for MoE experts kept in host memory (#29887)"`, then `33d6135c 2026-10-19 "replace MoE LRU cache with a 50/50 SLRU cache (#30637)"`. PR #23440 "MoE disk offloading for Metal" (revived 2026-11-14, +824/-69). PR #33248 "add disk-backed host cache" (opened 2026-11-28). PR #30594 "hybrid MoE expert cache with profile prefilling" (`--moe-cache-profile`). | Decide before code whether flamingo is a product layer over upstream paging (planner, curated models, parity and quality evidence, UX) rather than a fork with its own pager. Track #23440 and #33248 as the engine. | S | CONFIRMED |
| MLR-3 | P0 | **The real alternative is not a dense 9B but the same MoE at a lower quant that fits.** On 24 GB, Qwen3.6-35B-A3B UD-IQ3_XXS (13.2 GB) and UD-Q3_K_S (15.4 GB) fit resident and run at full Metal speed. On 16 GB, UD-IQ2_M (11.5 GB) does. Paging Q4_K_M (22.1 GB) into 8 GB only wins if its quality gain over IQ3/IQ2 is worth the lost speed. Nobody has measured that for this model. | HF API tree of `unsloth/Qwen3.6-35B-A3B-GGUF`: IQ2_M 11.52 GB, IQ3_XXS 13.21 GB, Q3_K_S 15.36 GB, Q4_K_M 22.13 GB. The same pattern holds for Gemma-4-26B (IQ3_XXS 11.42, Q4_K_M 16.95) and Qwen3-Coder-30B (IQ3_XXS 12.85, Q4_K_M 18.56). The quality cost of IQ3 versus Q4 on this model is not published. | Add to the Phase 0 gate a quality comparison on the owner's machine: paged Q4_K_M at `--mem 8G`, resident IQ3_XXS and IQ2_M, and dense Qwen3.5-9B Q4. Measure perplexity and KL against Q8 on a fixed corpus, plus a small coding and reasoning slice. If IQ3 resident is within about 1 point, the 24 GB pitch collapses to "free RAM for other apps". | M | CONFIRMED (sizes) / PLAUSIBLE (quality gap) |
| MLR-4 | P1 | **The 30–125B / 8 GB / 15 tok/s target is physically wrong at the top end.** Per-token cold expert bytes at Q4 are about 0.6 GB for Qwen3.6-35B, about 0.9 GB for Coder-Next 80B and about 2 GB for Qwen3.5-122B. The 122B's always-needed weights alone are about 5 GB at Q4, which leaves about 3% of its experts pinnable in 8 GB. Its Q4 GGUF (about 70 GB) also nearly fills the owner's 84 GB of free disk. | Configs re-fetched live from the HF API. Qwen3.5-122B-A10B: 48 layers, 256 experts, top-8 plus shared, expert intermediate 1024, 9.1B dense. Arithmetic in `share.py`. unsloth Qwen3.5-122B UD-IQ3_XXS alone is 44.75 GB. | Restate the target: 20–35B A3B/A4B fine-grained models at 8 GB with 15 tok/s or more as the Phase 0 gate; 80B A3B at a 16 GB budget as a stretch, with no promise of 15 tok/s; 120B-class out of the MVP. | S | CONFIRMED (arithmetic) / PLAUSIBLE (tok/s) |
| MLR-5 | P1 | **Hot sets transfer poorly, and adapted profiles overfit.** Coverage drops sharply on a held-out workload. A profile built from about 280 positions of one session scored near-uniform (11.6% / 28.0% / 55.0% for the top 10/25/50%) on another session. colibrì's own docs say self-coverage "overstates" and report 70% falling to 57.7% on a separate session. OLMoE has no hot experts at all. | `conc.py` on colibrì data: qwen38 shipped profile, self 40.8/68.6/90.4 vs holdout (MTP session) 29.4/56.0/82.7; auto-tier session, self 74.2/92.9/99.8 vs holdout 16.9/39.9/65.4. `docs/tuning.md:248-255`. colibrì issue #864: OLMoE top-32 of 64 covers 75%, about proportional. | Plan the budget from **holdout** coverage curves, never self-coverage. Treat the shipped profile as a prior. Let a frequency-aware LRU/SLRU do the real work. Adapt slowly, with decay and a minimum of about 50k tokens before repinning, and gate every repin on holdout. Show predicted coverage as a range. | M | CONFIRMED |
| MLR-6 | P1 | **Next-layer prediction is weaker on fine-grained models than the literature headline suggests.** The 90–97% accuracy figures (ExpertFlow up to 95%, HOBBIT about 96% top-1, Fate about 97%) come mostly from coarse models such as Mixtral 2-of-8 and datacenter batches. On fine-grained 8-of-256 routing, colibrì measures 71.6% recall. Edge0 reports that adjacent tokens share only about a quarter of a layer's experts. Prefetch can also be net negative when the disk is saturated. | arXiv 2410.17954 (ExpertFlow; Switch, Mixtral, Qwen1.5-MoE, DeepSeek-MoE; cross-domain drop 5–10%). `docs/tuning.md:259-268` ("On disk-saturated hosts hint-only PILOT can be net negative"). arXiv 2609.18063. PreScope (2509.23638) on prefetch competing with demand reads. | Implement the exact "next router on the current hidden state" hint as a low-priority, cancellable prefetch queue behind demand reads. Turn it off automatically when the measured hit gain is below its bandwidth cost. Do not budget on more than about 70% recall. | L | CONFIRMED (colibrì, Edge0, ExpertFlow) / PLAUSIBLE (HOBBIT, Fate figures from abstracts) |
| MLR-7 | P1 | **Coarse MoE models are bad candidates.** gpt-oss-20b/120b and Leanstral-119B have experts of about 14 MB at Q4 with top-4. One miss costs about 7× a Qwen3.6 miss, and with only 32–128 experts per layer there is little skew to exploit. Fine-grained Qwen3.6, Qwen3-Coder(-Next) and Gemma-4-26B are the good ones. Nemotron-3.5-Lightning (23 MoE layers of 52, 128 experts, top-6 plus shared) is a reasonable fourth candidate. | Configs via HF API. gpt-oss-20b: 24 layers × 32 experts, top-4, intermediate 2880. Leanstral `params.json`: 128 experts, top-4, expert hidden 2048, dim 4096. `share.py`: about 14 MB per expert. | Have a model admission rule in the planner: expert size of 4 MB or less at Q4, at least 128 experts per layer, and a published holdout curve. List coarse models as "works, slow". | S | CONFIRMED (configs) / PLAUSIBLE (skew) |
| MLR-8 | P1 | **"Output unchanged" needs a precise definition.** Paging is exact mathematically. Bit-identity with unmodified llama.cpp still depends on the paged `MUL_MAT_ID` path using the same kernels, ubatch splits and reduction order. colibrì's GPU path is not reproducible at temperature 0 (#2211, in the baseline). A ulp-level difference can flip a greedy token after hundreds of steps. | Reasoned from PR #23440's design (slot remap, then the unmodified `MUL_MAT_ID`). The baseline §2 lists colibrì #2211. | Define two gates: (a) bitwise-identical logits against vanilla on the same backend, ubatch and thread count; (b) where (a) is impossible, identical greedy tokens for N=2,048 on a fixed prompt set plus a KL bound. Coordinate with QA. | M | PLAUSIBLE |
| MLR-9 | P2 | **Shared profiles can leak languages and topics.** Profiles hold counts only, but routing specialises by language: "high- and low-resource languages tend to activate largely disjoint expert sets", with specialisation strongest in the final layers. A profile adapted to one user can reveal that they write Bulgarian or work on, say, Rust or medical text. | arXiv 2604.03592 (live). arXiv 2605.29714 (search result, not fetched). Counts-only format: colibrì `docs/routing-telemetry.md`. | Keep adapted profiles local by default. Make sharing opt-in, and coarsen first: per-layer top-N sets without counts, last 4 layers dropped, minimum token count. Never upload profiles automatically. | S | CONFIRMED (format, language result) / PLAUSIBLE (inference attack) |
| MLR-10 | P2 | **Profiles and quantisation.** Routing is computed from activations, so a profile in (layer, expert) coordinates transfers across quants of the same model, up to small router flips caused by quantisation noise. The bytes a given pin costs scale with the quant. Profiles must be keyed to the model, not the file. | colibrì profiles are indexed by layer and expert with an engine hash header (`docs/routing-telemetry.md`). Quant router-flip rate not measured. | Key profiles by base-model ID plus architecture hash. Store counts, not byte plans, and convert to slots at plan time per quant. Measure top-k overlap at Q8 vs Q4 vs IQ3 once in Phase 0. | S | PLAUSIBLE |
| MLR-11 | P2 | **The baseline mislabels the research.** FluxMoE is expert paging plus lossless compression on H20/L40S servers, with no prediction. arXiv 2606.10493 (OSDI '26) is a CPU-GPU hybrid design that explicitly argues *against* "capacity-reduced models (quantized, distilled, rerouted)" and calls decode under 20 tok/s sub-baseline. Only ExpertFlow is predictive, and it is exact with runtime correction. | arXiv 2604.02715 v3, 2606.10493, 2410.17954 v2 (all live). | Fix baseline §3. Cite ExpertFlow, HOBBIT, ProMoE, Fate and MoE-CORE for prediction. MoE-CORE (2610.01950) shows the honest split: exact main path, optional approximate "score-based substitution" of low-score misses. | S | CONFIRMED |
| MLR-12 | P2 | **Edge0 is a moving and differently licensed target.** The README now leads with edge0-145b and edge0-120b (released 2026-11-13; 48 layers × 512 experts, K=10 plus 1 shared, natively 4-bit) on an edge0-strata fork. Its only Mac number is on an M2 Ultra. Model weights use the "Edge0 Community Model License 1.0", which needs written permission for commercial services. The 35B tier is now "previous release". | `raw.githubusercontent.com/Edge0-AI/Edge0/main/README.md` (live). Paper: ±40% run-to-run spread on single-shot benchmarks. | In Phase 0, measure Edge0 35B only as an approximate reference, with quality reported. Do not position flamingo against the 145B tier. | S | CONFIRMED |
| MLR-13 | P2 | **Benchmark noise.** Edge0 reports ±40% run-to-run spread for single-shot runs on Apple hardware. colibrì needs a frozen usage history (`USAGE_SAVE=0`, `REPIN=0`) for reproducible runs. A self-adapting pager makes every run depend on the run before it. | arXiv 2609.18063. colibrì `docs/tuning.md` (reproducibility section). | The public benchmark freezes the profile, reports cold and warm separately, uses at least 5 runs with median and IQR, and fixes the prompt set (code, chat, one non-English). | S | CONFIRMED |
| MLR-14 | P3 | **Dense models.** The comparable dense technique is activation-sparsity FFN offload (Apple's "LLM in a flash", and its successors). It needs a trained sparsity predictor and is exact only with fallback. On SwiGLU models the natural sparsity is low. It is not worth MVP scope. MoE-only is a growing niche: nearly every 2026 open release above 20B in this review's list is MoE. | Model list in §4. "LLM in a flash" (arXiv 2312.11514) from memory, not re-fetched. | Keep MoE-only. Say so plainly in the README. | — | PLAUSIBLE |

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| colibrì: "71.6% predictable one layer ahead" | colibrì `docs/tuning.md:259-262`, `README.md:585` | True, but narrower than stated: GLM-5.2 only, recall of the true top-8 from layer L+1's router on layer L's state; 41.3% for the same-as-last-token baseline. Can be net negative on saturated disks. |
| colibrì pins a hot set "learned from the user's own conversations" | `docs/tuning.md:236-255`, shipped profiles, `conc.py` | Mechanism confirmed. Self-coverage overstates; holdout coverage is about 12 points lower on the vendor-style profile and collapses for small adapted profiles. |
| llama.cpp PoC #23324 numbers (38.1 / 27.5 / 22.1 / 12 tok/s) | `gh api graphql` discussion #23324; PR #23440 body | The discussion has not moved since 2026-09-21 (7 upvotes, 5 comments). The work continues as PR #23440, rebased on the merged `llama_moe_cache`: Qwen3-30B-A3B Q6_K on M3 Pro 36 GB, 41.9 vanilla, 30.0 tok/s at 9.4 GiB RSS, 25.9 at 7.1 GiB, 15.7 at 4.3 GiB. RSS excludes the OS file cache, and on a 36 GB machine the whole 25 GB file likely sits in that cache. These runs do not yet prove an 8 GB budget with SSD reads. |
| "Whether the llama.cpp RFC moved after May 2026" (unknown) | `gh search prs`, commit history of `src/llama-moe-cache.cpp` | It moved a lot: GPU MoE cache merged 2026-10-07 (#29887), SLRU 2026-10-19 (#30637), CPU-share plus tuning script 2026-11-07 (#30966). Open: #23440 (Metal disk), #33248 (disk-backed host cache, opened 2026-11-28), #30594 (profile prefill). |
| Edge0: trained prerouter (K=4) "to avoid per-layer disk stalls" | arXiv 2609.18063 full text | Approximate, not exact. K halved from 8, recovery LoRA, average −3.9 points vs fp16, AIME −6.1 (35B). The prerouter is worth +0.5 tok/s on the 24 GB M4 Pro (19.9 vs 20.4), and +80–84% only on a 16 GB M2. |
| Edge0: "mlx-lm 3.9 tok/s at 18.2 GiB" baseline | Paper | Reported as stated. At 18.2 GiB on 24 GB, the baseline was likely swapping, so the comparison flatters Edge0. |
| Edge0 Apache-2.0 | README (live) | The framework code is Apache-2.0. The model weights use the Edge0 Community Model License 1.0, with commercial-service restrictions. |
| ExpertFlow / FluxMoE / 2606.10493 = "predictive expert caching and scheduling" | arXiv (live) | Only ExpertFlow is predictive, and it is exact with correction. FluxMoE is paging plus lossless compression. 2606.10493 is a CPU-GPU hybrid that argues against reduced models. |
| Qwen3.6-35B-A3B exists, Apache-2.0, 23 GB | HF API, config, unsloth tree | Released 2026-04-15, Apache-2.0, 40 layers, 256 experts, top-8 plus 1 shared, expert intermediate 512, hidden 2048. Q4_K_M 22.13 GB, Q8_0 36.9 GB. |
| Qwen3.8-Flash-Next (80 GB IQ2_XS in colibrì) | HF API config | 180B, 48 layers × 512 experts, top-10. Licence "qwen-community-1.0", not Apache. Outside the 8–32 GB / 15 tok/s target. |
| GGUF builds exist for the candidate models | HF API search | Yes: unsloth, bartowski and ggml-org for Qwen3.6-35B, Qwen3-Coder-30B, Qwen3-Coder-Next, Gemma-4-26B and Nemotron-3.5-Lightning. unsloth for Qwen3.5-122B. |
| Dense alternatives are much worse | Vendor cards (Qwen3.5-9B and Qwen3.6-35B re-fetched live) | Worse on coding and reasoning, not on tool use. Qwen3.5-35B-A3B vs 9B on TAU2: 81.2 vs 79.1; on BFCL-V4: 67.3 vs 66.1. Gemma-4 26B-A4B vs 12B on Tau2: 68.2 vs 69.0. A dense fine-tune (MiMo-V2.6-Distill-Qwen-9B, MIT) reaches SWE-bench Pro 44.6 vs 49.5 for Qwen3.6-35B, though the harnesses differ. |

Routing concentration measured here (`conc.py`: per-layer coverage of real selections by the
top 10% / 25% / 50% of experts, ranked on a profile):

| Ranking from | Scored on | Top 10% | Top 25% | Top 50% |
|---|---|---|---|---|
| qwen36 shipped profile | itself | 33.4 | 59.2 | 83.3 |
| qwen38 shipped profile | itself | 40.8 | 68.6 | 90.4 |
| qwen38 shipped profile | separate Vulkan MTP session | 29.4 | 56.0 | 82.7 |
| qwen38 shipped profile | separate auto-tier session | 11.6 | 28.0 | 55.0 |
| auto-tier session (about 281 positions) | itself | 74.2 | 92.9 | 99.8 |
| auto-tier session | MTP session | 16.9 | 39.9 | 65.4 |
| uniform (no skew) | — | 10 | 25 | 50 |

Reading this table:

- There is real skew: the top quarter of experts serves 56–69% of selections on matched
  workloads.
- A profile from the wrong workload can be no better than random.
- A small, adapted profile is the worst case: near-perfect on itself, poor elsewhere.
- The shipped Qwen profiles hold only about 2,500 tokens of history each (796,160 / (40×8)
  and 1,194,240 / (48×10) selections). That is far too little for a stable prior. The four
  qwen38 history files of 2026-10-25/26 in the colibrì clone are byte-identical, so they are
  not independent samples.

Physics sketch for the first demo, assuming an 8 GB budget with Qwen3.6-35B-A3B at Q4_K_M:

- Experts take about 19.8 GB and the dense part about 2.3 GB. That leaves about 4.7 GB after
  KV cache and compute buffers, or about 24% of experts pinnable.
- Self-coverage at that pin is about 57%; holdout is about 45%. The LRU adds some on top.
- Expected miss traffic is about 0.35–0.5 × 0.62 GB, or about 215–310 MB per token.
- 15 tok/s therefore needs about 3.2–4.6 GB/s of sustained 1.9 MB random reads from the M5's
  SSD while the GPU computes. That is plausible but at the edge (PLAUSIBLE; INF should measure
  it).

## 5. Changes to the proposal (baseline §4)

1. **Positioning.** Replace "30–125B MoE models … at 15 tok/s or more" with "20–35B
   fine-grained MoE models (A3B/A4B class) at Q4 quality within an 8 GB budget at 15 tok/s or
   more; 80B A3B models within 16 GB as best-effort". Strike 125B from the MVP.
2. **Component 1 (pager).** Build on, or contribute to, upstream `llama_moe_cache` and PR
   #23440 / #33248 rather than writing a separate pager. Adopt its SLRU. Make the
   fork-or-contribute decision explicit (MLR-2).
3. **Component 2 (learned placement).** Rewrite it as "frequency prior plus exact lookahead
   prefetch":
   - a shipped profile per model, with a published **holdout** coverage curve;
   - local adaptation with decay and a holdout check;
   - next-layer router-on-current-state prefetch that turns itself off when it does not help.
   Delete "a trained prerouter in the style of Edge0 comes later". Replace it with "an
   optional, separately labelled approximate tier (reduced K or predicted routing) is out of
   scope for the MVP and never inside the parity gate".
4. **Component 4 (correctness gate).** Define parity as (a) bitwise logits on the same backend
   and ubatch, and otherwise (b) identical greedy output for 2,048 tokens on a fixed prompt
   set plus a KL bound. Add a **quality-per-footprint** benchmark, beside "tok/s at X GB", that
   compares paged Q4 with resident IQ3/IQ2 and with dense 9–12B.
5. **Phase 0 gate.** Add: the quality gain of paged Q4_K_M over resident UD-IQ3_XXS of the same
   model must be measurable (perplexity/KL and a small coding slice), and the 15 tok/s must be
   measured with the file cache dropped or bounded, so reads really hit the SSD. Measure Edge0
   with its quality cost stated. Reproduce on Qwen3-Coder-30B-A3B first, which is the PR #23440
   architecture, then Qwen3.6-35B-A3B.
6. **Phase 3.** Remove "and the prerouter".
7. **Risks.** Add "upstream already merged a MoE cache and has open Metal disk-paging and
   profile PRs" and "lower-quant resident builds are the real alternative".

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| MLR-F1 | Exact expert paging on Metal (slot pool, SLRU, pinned set, demand `pread`), aligned with upstream `llama_moe_cache` / #23440 | Runs a 22 GB Q4 MoE in 8 GB without touching the output | XL | Upstream merges it first; fork drift | Must |
| MLR-F2 | Budget planner driven by holdout coverage curves: picks pins and slots from `--mem`, and prints a predicted tok/s range and hit rate | The `--mem 8G` promise becomes honest and explainable | M | Predictions off on unseen workloads | Must |
| MLR-F3 | Curated, tested model set: Qwen3.6-35B-A3B, Qwen3-Coder-30B-A3B, Gemma-4-26B-A4B (all Apache-2.0), each with a shipped profile | Works out of the box on models people want | M | Profiles overfit if built from too few tokens | Must |
| MLR-F4 | Quality-per-footprint report: paged Q4 vs resident IQ3/IQ2 vs dense 9–12B, perplexity/KL plus a coding slice, on the owner's M5 | The only proof that the product has a user | M | Gap may turn out small | Must |
| MLR-F5 | Parity gate: bitwise logits against vanilla on the same backend, plus a greedy 2,048-token check | Backs the "unchanged" claim | M | Kernel-path differences | Must |
| MLR-F6 | Exact next-layer lookahead prefetch: low-priority, cancellable, turns itself off | +5–15% where the disk has headroom | L | Net negative on a saturated SSD | Should |
| MLR-F7 | Local profile adaptation with decay, a minimum token count and holdout-gated repin | Better hit rate on the user's own workload | M | Overfitting; non-reproducible benchmarks | Should |
| MLR-F8 | `flamingo profile stats`: coverage curve, hit rate and miss bytes per token | Users and reviewers can see why speed is what it is | S | Low | Should |
| MLR-F9 | Opt-in profile export, coarsened (top-N sets, no counts, no final layers) | Community priors without leaking languages or topics | S | Residual leakage | Could |
| MLR-F10 | Qwen3-Coder-Next 80B at a 16 GB budget, best-effort | Strongest coding model that fits the owner's disk (Q4_K_M 48.5 GB) | M | Below 15 tok/s; disk pressure | Could |

**First demo.** Qwen3.6-35B-A3B UD-Q4_K_M (22.1 GB, Apache-2.0) at `--mem 8G` on the 24 GB M5,
with a browser and an IDE open. Show it side by side with vanilla llama.cpp on the same file,
which cannot hold it resident and pages through the OS, and with the resident UD-IQ3_XXS
(13.2 GB). Show tok/s, memory and a quality number. Use about 36 GB of the 84 GB disk for Q4,
IQ3 and Qwen3.5-9B together.

**MVP three, and why:**

- **Qwen3.6-35B-A3B.** The best quality per byte. It has a shared expert, small experts and the
  most demand.
- **Qwen3-Coder-30B-A3B.** The same architecture class as the upstream PR, so it is the
  reproduction baseline. It has no shared expert, which tests the pager without one. It serves
  the coding audience.
- **Gemma-4-26B-A4B.** A second vendor and a different MoE layout (dense MLP plus 128 experts),
  which tests generality. It is very popular, with 4.6 M GGUF downloads. It is weak at agentic
  coding: SWE-bench Verified 17.4 on Qwen's own comparison table.

Nemotron-3.5-Lightning-30B-A3B is the alternate if a hybrid-Mamba family is wanted, but note
its openmdw licence and its 25.3 GB Q4_K_M.

## 7. Questions

**For the owner**

1. Is an explicitly labelled approximate tier (reduced K or predicted routing) acceptable at
   all, or is "output unchanged" absolute? MLR recommends absolute for the MVP.
2. Contribute to upstream #23440/#33248 and build the product layer on top, or maintain a fork
   with its own pager?
3. Target machine: 16 GB or 24 GB? On 24 GB a resident IQ3 build is a strong alternative. On
   16 GB the case for paging is stronger.

**For other roles**

- **INF:** What sustained throughput does the M5 internal SSD give for 1.9 MB `pread`s at
  queue depth 8–16 while Metal computes? Does the unified buffer cache count against `--mem`?
  Can it be bounded (`F_NOCACHE`), so that the 8 GB claim is real rather than the file cache
  doing the work, as it likely does in the PR #23440 runs on a 36 GB machine?
- **QA:** Is bitwise logit parity with vanilla achievable when `MUL_MAT_ID` reads from a slot
  pool, or must the gate be greedy-token identity plus KL? How do you freeze an adaptive
  profile for reproducible public benchmarks?
- **PRD:** Is "Q4 quality in 8 GB while the IDE runs" a strong enough benefit over "IQ3
  resident at full speed" for the target user? Does the coding-and-reasoning-only quality gap
  narrow the segment?
- **RED / GTM:** With upstream already merging the cache and profile prefill, what remains
  defensible: the planner, curated profiles, the quality evidence, or the UX?
- **SEC:** Do the Edge0 model licence and qwen-community-1.0 exclude those models from a
  curated list?
