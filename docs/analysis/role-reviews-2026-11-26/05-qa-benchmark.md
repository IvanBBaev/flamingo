# 05 — Senior QA / Benchmark Engineer (QA)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Evidence base: llama.cpp `master` at `b671865c` (shallow clone, read only, 2026-11-26), upstream
PR #23440 and discussion #23324, colibrì at `e479104`, the Edge0 repository documents, GitHub's
runner reference, and read-only inspection of the owner's machine. Nothing was built or run, so
no speed or parity number in this report is my own measurement. Run times are estimates.
Where the brief's nine questions are answered: Q1 → QA-1, §5.2; Q2 → §2 table, QA-10;
Q3 → QA-2, QA-3, §5.3–5.4; Q4 → QA-3, QA-13, §4; Q5 → QA-6; Q6 → QA-9; Q7 → QA-11, QA-12, §5.6;
Q8 → §5.5; Q9 → QA-4, §5.7.

## 1. Verdict

**CONDITIONAL GO — 5/10.** The correctness half of component 4 can be gated: upstream already
ships a tiny-MoE generator, a device-versus-CPU check, a same-device bit-exact check, a routing
trace and a KL-divergence tool, so "output unchanged" can be a machine-checked invariant, provided
placement never selects the compute path. The speed half cannot be gated as written: "tok/s at
X GB" has no memory metric, no enforced budget and no cache state, and none of the three published
methods we would compare against both counts the page cache and enforces a budget on macOS. Every
Metal check can run only on the owner's laptop, which swung between the warning and normal
memory-pressure states with about 13 GB in swap during this review and is shared by parallel
sessions. Conditions: (a) Phase 0 opens with an A/A determinism measurement and adopts the parity
definition in §5.2; (b) the memory metric and budget condition in §5.3 replace "within 8 GB";
(c) the Phase 0 exit becomes the pass/fail table in §5.7; (d) the per-merge gate carries no
wall-clock assertion and performance runs are serialised and pre-flighted. The Phase 0 bar itself
is weak: Edge0 already publishes 15.9–16.1 tok/s with unchanged output at 3.26 GiB on an M5, so
passing "15 tok/s within 8 GB" would not show an advantage.

## 2. What is strong

- **The parity rule has a proven precedent and a proven counter-example.** colibrì states
  "placement only ever decides speed" and its issue #2211 shows what follows when a tier changes
  the compute path: output not reproducible at temperature 0 while the kernels themselves show
  "0 bit differences across identical launches". The proposal can adopt the rule and test it.
- **Upstream gates Metal on self-hosted Macs** (`.github/workflows/ci-self-hosted-metal.yml`,
  `runs-on: [self-hosted, macOS, ARM64]`). A gate that lives on one Mac is upstream's practice,
  not a workaround.
- **The owner's chip is the competitor's reference chip.** Edge0's macOS row is an Apple M5 with
  16 GiB; colibrì issue #2921 is an M5 Air. Same-machine comparison, which Phase 0 already asks
  for, is the right instinct and is feasible.
- **Phase 0 is a kill gate placed before product code.** It needs a definition, not a redesign.
- **Most of the test machinery exists upstream** (answer to Q2):

| Tool (path at `b671865c`) | What it outputs | Use for us | Limit |
|---|---|---|---|
| `tests/test-llama-archs.cpp` | Generates tiny random models per architecture (`-o <dir>` saves `<arch>-moe.gguf`, line 1362); device logits vs CPU by NMSE, fail above `1e-4` (1552–1557); save/load roundtrip on the same device compared with `!=` on floats (bit-exact); has a "MoE cache" config (1462) | Template for the per-merge parity test and for the fixture generator | MoE-cache config forces `n_ubatch = 2` (984–988); 64 experts only for `DEEPSEEK2` (200, 838) |
| `examples/debug` (`llama-debug --save-logits`) | Raw FP32 logits as `.bin` | Primary parity artefact: hash and compare bit patterns | One prompt per run; needs a wrapper |
| `tools/results/results.cpp` (`llama-results --check`) | NMSE against a stored result, fail above `1e-6` (129–132) | Drift check against a committed reference | Tolerance, not identity |
| `tools/perplexity` `--kl-divergence-base` / `--kl-divergence` | PPL, ln(PPL ratio), mean/max KLD, percentiles, mean and RMS Δp, "Same top p" | Nightly statistical cross-check | Logits stored as uint16 (line 93); about 77 MB per 512-token chunk for a 152k vocabulary (lines 1732–1738; my arithmetic, vocabulary size from memory) |
| `tools/llama-bench` | Average and stddev tok/s for prompt and generation; `-r`, `--delay`, `-o csv\|json\|jsonl\|md\|sql` | Unpaged baseline only | Prompt is `std::rand() % n_vocab` tokens: random routing, useless for a pager |
| `tests/test-backend-ops.cpp` | Per-op pass/fail vs CPU; modes `test`, `grad`, `perf`, `support`; `-b MTL0`, `-o <op>`, `--output csv\|sql` (16146–16166) | Gate for any new or changed Metal op | Op level; says nothing about the pager |
| `LLAMA_MOE_CACHE_TRACE` + `scripts/moe-cache-tune.py` | Binary routing trace (`MCT1`, `src/llama-moe-cache.cpp:644–652`); offline replay through a copy of the cache logic | Deterministic pager tests with no GPU and no model | Tied to upstream's cache format |
| `scripts/compare-logprobs.py` | Dumps log-probabilities from two OpenAI-compatible endpoints and writes a comparison report | End-to-end check through our API proxy | Top-n log-probabilities only; tolerance |

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| QA-1 | P0 | "Identical output at temperature 0" is undefined, and run-to-run determinism of unmodified llama.cpp on Metal cannot be assumed. Two nondeterminism bugs in the Metal MoE path were fixed in the last six weeks, and upstream documents that logits depend on batch size. Whether the M5 is bit-stable today is unmeasured. | PR #31084 (merged 2026-11-08): tie selection "depended on the thread timing. This caused a non-deterministic KLD (from 0.0004 to 0.011 between runs)". PR #30795 (merged 2026-10-19): "rare non-deterministic wrong results". `tools/server/README.md:606`: logits "are **not** guaranteed to be bit-for-bit identical for different batch sizes". | Measure A/A first (same binary, same flags, N runs, hash FP32 logits). Adopt §5.2. Pin the base commit at or after both fixes. If A/A is not bit-identical, the gate becomes a tolerance calibrated on A/A and the public claim is re-worded. | S | CONFIRMED |
| QA-2 | P0 | "Within 8 GB" names no memory metric and macOS offers no way to enforce a budget (no cgroup). The four sources use four different figures, so their numbers are not comparable with each other or with ours. | Discussion #23324: "wired GiB". PR #23440: "Peak process RSS". Edge0 `edge0-infer/docs/benchmarking.md`: `phys_footprint`, "clean file pages ... such as model file pages in the page cache, are not counted"; `docs/legacy-models.md`: "Memory metrics differ by platform and cannot be compared directly". colibrì `docs/benchmarks.md`: RSS. Edge0's Linux rows use cgroup `MemoryMax=20G`; nothing equivalent exists for its macOS row. | Adopt §5.3: footprint of all product processes, plus resident model-file pages, plus system evidence, under an enforced budget. | M | CONFIRMED |
| QA-3 | P0 | No published macOS number accounts for the page cache, and upstream has no uncached read path on macOS. A `pread` miss on a machine with spare RAM is a memory copy, not an SSD read. The RFC and PR numbers come from a 36 GB machine reading a file that fits in its cache; on a 24 GB machine with an 8 GB budget and other applications open, misses reach the disk. That the published runs were cache-served is my inference. | PR #23440 diff: plain `pread(read.file->file_id(), ...)`, no `F_NOCACHE`. `src/llama-mmap.cpp:403–421`: direct I/O only under `__linux__` and Windows; `common/arg.cpp:2673` "use DirectIO if available". colibrì `docs/benchmarks.md:200–205`: "the whole 7 GB container is in the page cache, so a miss is a memcpy and not a device read"; "cap 32 alone ranged from 13.97 to 20.62 tok/s across sessions". | Phase 0 measures three states: warm, cold, and uncached reads (`F_NOCACHE`) under an enforced budget. The headline number is the enforced-budget one. | M | CONFIRMED |
| QA-4 | P0 | The Phase 0 exit is not testable: no model, quantisation, prompt, token count, run count, cache state, memory metric, prefill limit or reference for "identical". The bar is also not anchored. The RFC's own row omitted by the baseline is 16 slots ≈ 7.8 GiB wired → 15.7 tok/s on an M3 Pro 36 GB: zero margin. Edge0's exact mode already publishes 15.9–16.1 tok/s at 3.26 GiB on an M5 16 GiB. | Discussion #23324 table; PR #23440 table (5674 MiB → 25.9 t/s at 7.1 GiB RSS; 2837 MiB → 15.7 at 4.3); Edge0 `edge0-infer/docs/benchmarking.md` reference figures. | Replace with §5.7. Add a relative criterion against Edge0 `actual` and colibrì on this machine. | S | CONFIRMED |
| QA-5 | P1 | "Unmodified llama.cpp" is a moving reference with three variants: no MoE cache, the merged `llama_moe_cache` (`--moe-cache-mib`), and the open disk PR. Upstream does not claim bit-exactness between cached and uncached paths: the cache configs are compared with CPU by NMSE, and the PR skips the bit-exact roundtrip for its disk config. | `docs/moe-cache.md`, `src/llama-moe-cache.cpp` on master; PR #23440 test change (`&& !dc.moe_cache_disk`); PR state OPEN, conflicting, declined by a maintainer on 2026-11-14. | Pin the reference to a commit and a flag set. Make "unpaged" the degenerate case of the pager (slots = all experts, same ops) so that on-versus-off can be bit-exact. Re-run level 0 on every upstream bump. | M | CONFIRMED |
| QA-6 | P1 | GitHub-hosted runners cannot gate Metal or real models. Standard macOS arm64: 3 CPU, 7 GB RAM, 14 GB SSD. Metal there is a paravirtual device that upstream excludes from its end-to-end tests. | GitHub-hosted runners reference (docs.github.com, read 2026-11-26); `.github/workflows/build-apple.yml`: "Metal Paravirtual devices are difficult to support -> disable", excluding `test-llama-archs\|test-llama-context\|...`. | Hosted CI: build, CPU tests, TypeScript tests, tiny-MoE parity on CPU. Laptop: everything Metal. The merge rule needs both. | M | CONFIRMED |
| QA-7 | P1 | The only gate host is noisy. Readings on 2026-11-26 while the nine review sessions ran: pressure level 2 (warning) twice, then 1; swap 12.1–13.1 GB used of 13.3–14.3 GB; on battery at 13:58. `cmake`, `ninja`, `hyperfine` and `flock` are absent. A timing assertion in the per-merge gate will flake, and an autonomous session facing a flaky gate retries until green. | `sysctl kern.memorystatus_vm_pressure_level vm.swapusage` → `2`, `used = 13131.38M` (13:50); `1`, `used = 12971.88M` (13:58); `pmset -g batt` → "Now drawing from 'Battery Power'"; `which cmake ninja hyperfine flock` → not found. | No wall-clock assertion per merge. Performance runs take a machine-wide lock (`/usr/bin/lockf` exists) and a pre-flight that returns INVALID, not FAIL, on battery, thermal warning, pressure above normal or swap growth. | M | CONFIRMED |
| QA-8 | P1 | The M5 runs a different Metal kernel path from every machine behind the published llama.cpp numbers. The tensor API is enabled only for M5 and A19 or newer, so determinism and speed evidence from M1–M4 does not transfer. | `ggml/src/ggml-metal/ggml-metal-device.m:1148–1164` ("tensor API disabled for pre-M5 and pre-A19 devices"; `GGML_METAL_TENSOR_DISABLE`). | Parity matrix × {tensor on, tensor off}. Every benchmark record states which path ran. | S | CONFIRMED |
| QA-9 | P1 | The existing small MoE GGUF cannot test a pager. `stories15M_MOE` has 4 experts, 2 used per token, and the four experts are copies of one network, so loading the wrong expert gives the same output and eviction never happens. | Hugging Face `ggml-org/stories15M_MOE` model card ("repeated 4 times to make 4 experts"), config `num_local_experts` 4, `num_experts_per_tok` 2; used at `tools/server/tests/utils.py:669–670`. | Write a fixture generator on the `test-llama-archs` pattern: 64 or more experts with distinct weights, top-k 8, 4–6 layers, a ramped router bias to avoid ties, a few MB on disk. | M | CONFIRMED |
| QA-10 | P1 | Upstream's statistical and speed tools cannot carry the two claims. The KLD tool quantises logits to uint16, so it has a non-zero floor and cannot show identity; perplexity alone hides small errors. `llama-bench` feeds random tokens, which gives routing unlike any real prompt. | `tools/perplexity/perplexity.cpp:93`, `1732–1738`; `tools/llama-bench` (`tokens[i] = std::rand() % n_vocab`). | Raw FP32 logit hashes are the primary parity evidence. KLD runs nightly with a threshold calibrated on base-versus-base. Speed comes from our own harness with real prompts (§5.4). | M | CONFIRMED |
| QA-11 | P1 | Pager failures are silent, and prefill and decode are different test subjects. Upstream's cache is used only for small ubatches; the PoC requires `-ub * n_expert_used <= n_slots`. The main bug class is a slot reused while a submitted command buffer still reads it, which corrupts output without a crash. | `tests/test-llama-archs.cpp:984–988` ("the MoE cache is only used for small ubatches"); discussion #23324 constraint. The use-after-evict risk is reasoned from the design, not observed. | Parity is tested separately for prefill and decode. Stress tests at the minimum slot count with distinct-weight experts, eviction storms, parallel server slots and shrink during generation (§5.6). | L | PLAUSIBLE |
| QA-12 | P1 | The control plane is untestable per merge without an engine contract. If planner, launcher and proxy tests need a 20 GB model and Metal, they will run nightly at best and the TypeScript side will merge unverified. | Reasoned from baseline §4 component 3 and §5 (parallel sessions, one laptop). | Define the engine contract first (flags, health, metrics, pager events, exit codes). Ship a fake engine that replays recorded token streams and pager events. All per-merge TypeScript tests use it. | L | PLAUSIBLE |
| QA-13 | P1 | Competitor comparisons are not like-for-like by default. Edge0's default `predicted` routing changes the output; only `actual` is "the model's original computation". Edge0 and colibrì use their own int4 containers, not the GGUF quantisation we would run. | Edge0 `edge0-infer/docs/benchmarking.md`: `predicted` "is faster; its output differs from `actual`"; M5 16 GiB: `predicted` 24.8–24.9 tok/s at 3.43 GiB, `actual` 15.9–16.1 at 3.26 GiB. | Compare against `actual` as the headline and report `predicted` separately. State bits per weight and a perplexity figure on the same text for every engine. | M | CONFIRMED |
| QA-14 | P1 | The implementer can edit the gate. An autonomous session that owns the tests, thresholds and golden hashes can turn the gate green by changing them, and nothing in the proposal shows the gate can fail. | Reasoned from baseline §5 (sessions merge behind a gate; the owner reviews). | A canary in the per-merge gate: a build with a deliberately wrong expert mapping must turn parity red. Golden hashes and thresholds live in a path whose change needs the owner's approval and is listed in the merge report. | M | PLAUSIBLE |
| QA-15 | P2 | Disk is a test constraint. About 83 GiB is free. One 20 GB GGUF, two competitor containers of similar size, KLD logit files (about 2.5 GB for 32 chunks by my arithmetic) and one build tree per parallel worktree do not fit without a plan. | `df` on this machine: 83 GiB free; perplexity README: "11 GiB for LLaMA 2 or 37 GiB for LLaMA 3" for a full logits file. | One shared read-only model directory, hashes instead of logit dumps, a chunk cap, a shared compiler cache, a disk pre-flight in the gate. | S | PLAUSIBLE |
| QA-16 | P2 | A public benchmark is a liability unless it carries its own controls. colibrì's table mixes community single datapoints, RSS and unstated run counts, yet its method document is good and keeps a retraction on record. | colibrì `docs/benchmarks.md`, `docs/benchmarking.md` ("Minimum viable report"). | Publish the method, raw logs, failed and INVALID runs, the A/A noise figure, and a retraction rule. Accept community datapoints only through a checker. | M | CONFIRMED |

## 4. Facts checked

| Claim (baseline) | Check | Result |
|---|---|---|
| §3: RFC "not merged when read"; "not checked: whether the RFC moved after May 2026" | `gh pr view 23440 --repo ggml-org/llama.cpp`; PR diff read | **Moved.** PR #23440 "MoE disk offloading for Metal" is open and conflicting (+824 −69, 24 files), rewritten on 2026-11-14 on top of a merged MoE cache. A maintainer declined it that day and asked for a generic NVMe/SSD tier. |
| §4: "only the memory-tiering layer is added" | `docs/moe-cache.md`, `src/llama-moe-cache.cpp` at `b671865c` | **Incomplete.** Master already ships an expert cache (host RAM → GPU) with `--moe-cache-mib`, a tuning script and a routing trace. The missing part is the disk tier. |
| §3: RFC row 38.1 / 27.5 / 22.1 / 12 tok/s | Discussion #23324 read | Figures match. **Two rows omitted:** 16 slots ≈ 7.8 GiB → 15.7 tok/s, and 128 slots ≈ 27.1 GiB → 30. Metric is "wired GiB" and "tok/s (after warmup)"; no tool, prompt, token count, run count or spread is given. |
| §3: RFC "exact inference" | Discussion and PR test change read | **Asserted, not shown.** No parity data in the discussion. The PR compares its disk config with CPU by NMSE on the Metal backend only and skips the bit-exact roundtrip for it. |
| §4 component 1: "a small patch that could go upstream" | PR #23440 size and review | **Doubtful.** 824 added lines over 24 files, declined in its current form. A second proposal in the same space exists (#31452, 2026-10-31, no comments). |
| §3: Edge0 "20.4 tok/s in 2.9 GiB on a 24 GB Mac mini M4 Pro" | Edge0 README, `docs/legacy-models.md`, `edge0-infer/docs/benchmarking.md` | **Not found** in the repository documents read. The repository now reports an M5 with 16 GiB: 24.8–24.9 tok/s at 3.43 GiB (`predicted`), 15.9–16.1 at 3.26 GiB (`actual`). The README headline has moved to a 145B model on an RTX 5090 D; the 35B release is "legacy". |
| §3: Edge0 prerouter "to avoid per-layer disk stalls" | Edge0 benchmarking document | **Missing qualifier.** The default mode changes the output. The exact mode is about 36% slower. |
| §2: colibrì "GPU output is not reproducible at temperature 0 (#2211)" | Issue #2211 read | **Confirmed**, still open. A follow-up reports bit-identical kernels and attributes the difference to placement choosing CPU or GPU compute per step. |
| §2: colibrì key technique `O_DIRECT` | colibrì `docs/benchmarks.md`, `c/tools/datapoint.py` | **Not on macOS.** "On macOS there is no O_DIRECT — iobench uses F_NOCACHE, which stops *new* caching but can't evict pages"; cold runs need `purge` (root) or a reboot. |
| §4 component 4: "CI compares logits and perplexity with unmodified llama.cpp" | GitHub runner reference; upstream workflows | **Not on hosted CI** for Metal or for any real model (7 GB RAM, 14 GB SSD, paravirtual Metal). Upstream uses self-hosted Macs. |
| §5: M5, 10 cores (4 + 6), 24 GB, about 84 GB free | `sysctl hw.memsize hw.perflevel*`, `sw_vers`, `df` | **Confirmed** (25,769,803,776 bytes; macOS 27.0.1; 83 GiB free). Not in the baseline: 16 KiB pages, 12–13 GB of swap in use, pressure level alternating between warning and normal. |
| §6: "whether the PoC code is public, builds today and still applies to current master" | PR #23440 | Public as a PR. Does not apply cleanly (conflicting). Build not attempted: outside my brief, and `cmake` is not installed. |

Not re-checked by me: Strata, Hugging Face `experts_offload`, colibrì #1502 and #2921, the Edge0
paper abstract.

## 5. Changes to the proposal

### 5.1 Component 4, replacement text

"**Correctness and measurement gate.** (a) Output is bit-identical across every pager
configuration and identical to the pinned upstream reference, checked on raw FP32 logits; if the
reference is not bit-stable against itself, the claim becomes 'within the run-to-run noise of
llama.cpp' and is gated by a tolerance calibrated on that noise. (b) Every speed number is
published with its memory figure, budget enforcement, cache state, prompt set, run count and raw
logs, under the protocol in the repository. (c) Hosted CI gates CPU and TypeScript; the owner's
Mac gates Metal; performance is checked nightly and at release, never per merge."

### 5.2 Parity definition and thresholds

Fixed for every comparison: binary, model file (sha256), prompt tokens, context size, `-b`, `-ub`,
threads, seed, server `cache_prompt` setting, tensor-API setting. Logits are compared as uint32
bit patterns at every position; any NaN or Inf fails.

| Level | Compared | Threshold | Tier |
|---|---|---|---|
| A/A | Reference binary against itself, 20 runs | 0 differing bits. If this fails, levels 0–2 switch to tolerance mode (below) | Phase 0, then nightly |
| 0 Build identity | Fork with the pager disabled vs upstream at the pinned commit | 0 differing bits, CPU and Metal | Per merge (tiny), nightly (real) |
| 1 Placement invariance | Minimum, middle and maximum slot counts; prefetch on/off; hot-set profile on/off; after an eviction storm; after a pressure shrink; pager-as-full-pool when the model fits | 0 differing bits across all | Per merge (tiny), nightly (real) |
| 2 Token level | Greedy generation through the server, 8 prompts × 512 tokens, prefill and decode both exercised | Identical token ids | Per merge (tiny), nightly (real) |
| 3 Statistical | `--kl-divergence` vs the pager-off base, 32 chunks | Mean KLD and "Same top p" no worse than base vs base | Nightly |
| 4 Absolute, model too large to run unpaged | Paged Metal vs CPU (mmap), 64 positions | NMSE ≤ 1e-4 on fixtures (upstream precedent); on real models, no worse than unpaged Metal vs CPU measured on a model that fits | Release |

Tolerance mode, used only if A/A fails: the paged-versus-reference distance must not exceed the
largest A/A distance over 20 runs (maximum NMSE per position, top-1 agreement), and level 2
becomes "top-1 agreement no lower than A/A". Level 1 is the only bit-exact check available for a
model that cannot run unpaged, which is the product's main case; it proves the output does not
depend on placement, not that it equals the reference. Level 4 covers that gap with a tolerance.

Design constraints this imposes on component 1: one kernel path for every placement; no CPU share
for misses; "unpaged" implemented as a full pool, not as a different graph; a routing and pager
trace; fault-injection hooks (slow read, short read, read error, forced eviction).

### 5.3 Memory metric and budget condition

"X GB" means all of the following, each recorded:

1. **Process figure.** Peak physical footprint summed over every product process (engine and
   control plane): `/usr/bin/time -l` "peak memory footprint" or `footprint`. It includes Metal
   buffers and compressed pages and excludes clean file pages. RSS and "wired" are not accepted.
2. **Cache figure.** Bytes of the model file resident in the buffer cache at peak, from a
   `mincore()` probe over a mapping of the file (the method `vmtouch` uses; not tried here).
3. **System evidence.** Swap-used delta of zero, pressure level normal for the whole run sampled
   at 1 Hz, compressor delta from `vm_stat`.
4. **Enforcement.** A ballast process wires RAM so that only X GB plus a stated OS allowance is
   available. On this machine `vm.global_user_wire_limit` is 19,585,050,869 bytes, enough for an
   8 GB budget. This is the nearest macOS equivalent of Edge0's cgroup rows; it is untested.

Claim rule: figure 1 + figure 2 ≤ X, with 3 clean, under 4. A number measured without enforcement
is labelled "unenforced, N GB free" and is not a headline.

### 5.4 Benchmark protocol

- Pre-flight, recorded; a violation marks the run INVALID: AC power, no thermal warning
  (`pmset -g therm`), pressure normal, lock held, Low Power Mode off, top ten processes by
  footprint listed.
- Cache state named beside every number: cold (after reboot, or `sudo purge` and a zero cache
  figure), warm (second run), uncached reads (`F_NOCACHE`).
- Five fresh processes per cell, 30 s cool-down, one warm-up request excluded, 512 greedy decode
  tokens, a fixed versioned set of eight real-text prompts including one of about 4,000 tokens.
- Reported separately: prefill tok/s, time to first token, decode tok/s as median and range,
  expert hit rate, bytes read from disk, the three memory figures.
- A/B effects under 10% are measured paired and interleaved (ABAB) in one session.
- Record: commit, exact command, model sha256 and quantisation, macOS build, chip, RAM total and
  free, tensor-API setting, all raw logs including failed and INVALID runs.

### 5.5 Gate tiers (run times are estimates, not measurements)

| Tier | Trigger | Contents | Host | Estimate |
|---|---|---|---|---|
| G1 | Every merge to `main` | TypeScript typecheck, lint, unit and contract tests against the fake engine; pager unit tests on a fake backing store under ASan, UBSan and TSan; trace replay; fixture parity levels 0–2 on CPU and Metal with tensor on and off; canary; incremental build. No timing assertion. | Hosted CI (CPU, TypeScript) and laptop (Metal) | up to 10 min |
| G2 | Nightly, under lock and pre-flight | A/A; real-model levels 1–3 on one model; short benchmark (3 processes × 2 budgets) compared with a rolling median, alert at −10%; rebase on upstream `master` and rerun G1 | Laptop | 45–90 min |
| G3 | Manual, before a release, after reboot | Full protocol cold and warm, enforced budgets of 8, 12 and 16 GB, level 4, competitor comparison, two-hour soak with pressure shrink | Laptop | 3–5 h |

### 5.6 Test strategy

- **Pager (C++).** Pure policy core (LRU, pinning, prefetch queue, shrink) with no Metal or file
  dependency; unit and property tests against a model implementation; trace replay for hit rate.
  Integration on the fixture: minimum slot count, eviction storm, misprediction (prefetch of the
  wrong experts must change speed only), pin overflow, shrink during generation, parallel server
  slots, prefill at the smallest legal pool. Fault injection: short read, `EIO`, file replaced
  during a run, kill -9 mid-read followed by a clean restart with level 2 intact.
- **Control plane (TypeScript).** Planner as a pure function with property tests (never exceeds
  the budget; never emits a pool below `-ub × n_expert_used`; monotonic in budget) and golden
  plans per hardware profile. Launcher and proxy against the fake engine: streaming, cancellation,
  engine crash mid-stream, restart, backpressure. API conformance against recorded OpenAI and
  Anthropic request and response fixtures. Download against a local HTTP server: resume,
  truncated body, wrong sha256, disk full.
- **Cross-boundary.** One contract test suite run against both the fake and the real engine.

### 5.7 Phase 0, rewritten

Order: (1) A/A on the pinned reference; (2) unpaged baseline speed and CPU reference logits;
(3) paged build at several slot counts, parity then speed; (4) colibrì and Edge0 under the same
protocol. One named model pinned by sha256 (proposal: a Qwen3-30B-A3B-class GGUF of 18–20 GB;
MLR to confirm).

| # | Criterion | Pass |
|---|---|---|
| E1 | Reference determinism | A/A: 0 differing bits over 20 runs, tensor on and off. Otherwise adopt tolerance mode and re-word the claim before continuing |
| E2 | Parity | Level 1: 0 differing bits over at least four pager configurations; level 2: identical token ids, 8 × 512 |
| E3 | Decode speed | Median ≥ 15 tok/s, minimum ≥ 13.5, five processes × 512 tokens, warm, enforced 8 GB budget; the cold and uncached-read figures are reported |
| E4 | Memory | Process figure + cache figure ≤ 8.0 GiB at peak; swap delta 0; pressure normal throughout |
| E5 | Prefill | For the 4,000-token prompt, time to first token ≤ 20 s (proposed; the owner sets it) |
| E6 | Relative | No exact-output competitor on this machine is both faster and smaller on a comparable model and quantisation. If Edge0 `actual` is, the result is "build something different" |
| E7 | Repeatability | A second full run on another day within ±10% of the median; raw logs kept |

Outcomes: all pass → Phase 1. E1 fails alone → continue with the re-worded claim. E3 or E4
fails → NO-GO for the 8 GB promise; retest at 12 GB before deciding. E6 fails → stop.

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| QA-F1 | Gate command with three tiers, machine-wide lock, pre-flight, INVALID status and canary | Autonomous merges can be trusted | M | Medium: lives on one noisy laptop | Must |
| QA-F2 | Fixture generator for a tiny MoE model (64+ distinct experts, top-k 8) | Pager bugs caught in seconds, no download | M | Low | Must |
| QA-F3 | Engine contract and fake engine for control-plane tests | TypeScript side verified per merge | L | Medium: contract drift | Must |
| QA-F4 | Pager and routing trace plus offline replay | Deterministic tests; data for placement work | M | Low | Must |
| QA-F5 | Truthful memory report in the CLI and API (footprint, cached model pages, hit rate, bytes read) | The user sees what the budget really cost | M | Low | Must |
| QA-F6 | `bench` command implementing §5.4 with a machine-readable record | Reproducible numbers from users, not anecdotes | M | Medium: users on battery or with a warm cache | Should |
| QA-F7 | `verify` command: parity self-test with published hashes | Trust on the user's own machine | M | Medium: hashes are per chip and per commit | Should |
| QA-F8 | Budget ballast for enforced-budget runs | An "X GB" claim that survives scrutiny | M | Medium: wiring RAM on a working laptop | Should |
| QA-F9 | Debug self-check mode: sampled checksum of slot contents against the file | Finds use-after-evict in the field | M | Low; slow when on | Should |
| QA-F10 | Results repository with a schema and a submission checker | Community datapoints that can be relied on | M | Low | Could |

## 7. Questions

For the owner:

1. Is "identical output" a hard promise? If the reference is not bit-stable against itself on the
   M5, is "within the run-to-run noise of llama.cpp" acceptable wording?
2. Can the laptop be left idle for a nightly window and rebooted for a release check? During this
   review it had about 13 GB in swap and was on battery.
3. Is `sudo` acceptable in gate tooling (`purge`, `powermetrics`)? Without it a cold run needs a
   reboot.
4. Would you buy a second, smaller Mac (16 GB or less) as the gate and benchmark host? It would
   make the budget physical instead of simulated and remove the shared-laptop problem.
5. Does "8 GB" mean the whole product's footprint or the expert pool only?

For other roles:

1. **INF:** Can the pager keep one kernel path and one operation order for every placement,
   including prefill with large ubatches, and can "unpaged" be a full pool rather than a different
   graph? Without that, bit-exact parity is not available.
2. **INF:** Will expert reads use `F_NOCACHE`, and what is the miss cost when the read reaches the
   SSD rather than the page cache? What rule stops a slot being reused while a command buffer
   still reads it?
3. **MLR:** Which model and quantisation for Phase 0, and which prompt set is representative of
   routing? Is any learned placement allowed to change the output, as Edge0's `predicted` mode
   does, and if so is it excluded from the "identical" claim?
4. **ARC:** What is the engine contract (flags, metrics, pager events, exit codes), and on which
   side does the pressure-shrink decision sit?
5. **REL / SEC:** Is a self-hosted runner on a personal laptop acceptable for a public
   repository, and who advances the pinned upstream commit and reruns level 0?
6. **PRD / GTM:** Is the headline absolute ("15 tok/s in 8 GB") or relative to Edge0 `actual` and
   colibrì on the same machine? Only the relative one says anything today.
7. **RED:** With an expert cache already merged upstream and a maintainer asking for a generic
   NVMe tier, is a benchmark-and-parity harness contributed upstream a better vehicle than a fork?
