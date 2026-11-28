# 04 — Senior Software Architect (ARC)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Verification for this report ran on 2026-11-28 against `ggml-org/llama.cpp` master
(shallow clone at `b671865`, committed 2026-11-26), the GitHub API and vendor docs. Line
references of the form `README.md:N` point to `tools/server/README.md` in that clone.

## 1. Verdict

**NO-GO for the v1 structure; CONDITIONAL GO for a much smaller product. Score 3/10 as
proposed.** The pager that v1 plans to write as a fork is already being built upstream, in
the open, by the llama.cpp code owner of that subsystem: a device-side MoE expert cache was
merged on 2026-10-07 and has had about ten follow-ups, and a disk-backed host tier is an open
PR since 2026-11-28 with M3 Pro numbers in the proposal's target range. `llama-server`
already ships the OpenAI and Anthropic APIs, Hugging Face download, a multi-model router with
memory-based unloading, slots and Prometheus metrics, so a TypeScript control plane that
re-implements these is a thin wrapper on someone else's moving target. What remains genuinely
missing upstream is narrow: a whole-process memory budget on unified-memory Macs (`--fit`
assumes host memory is unlimited), supervision under memory pressure, and an honest
"tok/s at X GB" benchmark. Conditions for GO: no fork, stock engine first, the control plane
stays off the data path, and Phase 0 measures stock upstream on the owner's M5 before any
product code.

## 2. What is strong

- **"Do not write a new engine" is the right call**, and the evidence for it is stronger than
  the baseline knew: upstream llama.cpp now has `--moe-cache-mib` and
  `--moe-cache-cpu-share` (`common/arg.cpp:2752-2771`), an LRFU-style cache in
  `src/llama-moe-cache.cpp` (984 lines, `moe_cache_lru` at line 26) and a tuning script
  (`scripts/moe-cache-tune.py`, documented in `docs/moe-cache.md`). Building on llama.cpp
  means inheriting this for free.
- **A memory budget is a real gap upstream.** The router's memory logic states "Host (CPU)
  memory is assumed to be unlimited, as with `--fit`" (`README.md:2235`). On a Mac with
  unified memory, host memory *is* the budget. "Tell it how much memory you give it" targets
  exactly what upstream does not model.
- **The correctness gate against unmodified llama.cpp** is the right product invariant, and
  upstream already has the machinery to reuse: `tests/test-llama-archs.cpp` builds
  random-weight GGUF fixtures in-process (`gguf_init_empty`, line 251), runs them with
  `moe_cache_size` set (lines 974-986, 1415-1418) and fails above NMSE 1e-4 (line 1555).
- **Ports and adapters with Zod contracts fits a supervisor/planner well**: the domain
  (planning, supervision) is pure logic and the infrastructure (engine process, OS probes,
  Hugging Face) sits behind ports, so most of it is testable without a model.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| ARC-1 | P0 | Component 1 (expert pager in a fork) is obsolete before it starts. Upstream merged a GPU cache for host-resident experts (#29887, 2026-10-07, +761/-18) and iterated on it at least ten times (SLRU #30637, ClassLRU #31233, CPU misses #30966, multi-GPU #30112, #33133 on 2026-11-27). The code owner of `src/llama-moe-cache.*` (CODEOWNERS line 90) declined the Metal-specific pread PR #23440 on 2026-11-14 ("not worth the opportunity cost… looking for a generic NVMe/SSD disk solution") and the same author opened the generic disk tier #33248 on 2026-11-28: `pread -> host -> device`, Qwen3-30B-A3B Q6_K on M3 Pro 36 GB, 18.39 t/s at 10.10 GiB RSS, 11.18 t/s at 6.11 GiB. | `gh search prs --repo ggml-org/llama.cpp "moe cache" --merged`; `gh pr view 23440 / 33248 --repo ggml-org/llama.cpp`; `CODEOWNERS:90` | Drop the fork. Engine policy becomes "stock upstream; at most one patch that is an open upstream PR, carried temporarily". Track #33248 as the pager. The project's own engine work, if any, is contributing to that PR, not owning a parallel one. | S (decision) | CONFIRMED |
| ARC-2 | P0 | The proposed TypeScript control plane duplicates most of `llama-server`. Present today: OpenAI chat/completions/responses/embeddings (`README.md:9, 1369-1828`), Anthropic `/v1/messages` and `/v1/messages/count_tokens` (`README.md:1845, 1894`), Hugging Face download via `-hf` and `POST /models` (`README.md:104, 2526`), router mode with `--models-max` and LRU `--models-memory-margin` (`README.md:235-239, 2221-2236`), `/slots` with save/restore of prompt cache (`README.md:1098, 1272-1312`), Prometheus `/metrics` (`README.md:1246`), load progress over SSE (`README.md:2439`), sleep on idle (`README.md:2607`). Other wrappers already target the remaining planner niche: dotLLM issue #1935 ("`--moe-cache-mib auto`"), toshllm's "Dynamic MoE planner" (#206), Unsloth Studio's estimate-memory (#19795), AnythingLLM feature request #7186. | Clone `tools/server/README.md`; `gh search issues "moe-cache-mib"` | The control plane must not sit in the request path and must not re-implement any API: clients talk to `llama-server`'s port. The control plane is planner + supervisor + benchmark. Accept that this is a thin layer and say so in positioning. | S (decision) | CONFIRMED |
| ARC-3 | P0 | Phase 0 measures the wrong thing. It plans to reproduce the May PoC (which needed `--no-mmap --no-warmup`); the PoC has since been rewritten on top of `llama_moe_cache`, is `CONFLICTING` with master two weeks after its rebase, and the maintainer direction is #33248. The go/no-go question is now "does stock upstream (+ #33248) reach 15 tok/s within 8 GB on an M5 24 GB?". If yes, the engine part of the product exists already; if no, a solo TS developer will not beat the subsystem owner at it. | `gh pr view 23440 --json mergeable` → `CONFLICTING`; `gh pr view 33248 --json mergeable,isDraft` → `MERGEABLE`, draft | Rewrite Phase 0: Homebrew `llama.cpp` v1.1.0 with `-cmoe --moe-cache-mib N`, then #33248 built in a scratch dir with `--moe-cache-host-mib`, on one ~20 GB MoE model, recording phys_footprint, tok/s decode and prefill at 4K. Decide after that, not after a fork exists. | M | CONFIRMED (options exist) / outcome PLAUSIBLE |
| ARC-4 | P1 | Process boundary. A native addon (or linking llama.cpp as a library) would put Metal crashes and allocator faults inside the control-plane process, tie the engine ABI to the Node/Bun version, and forbid swapping stock vs patched engines. Upstream exposes no run-time steering of the cache: no MoE references in `tools/server/*.cpp` (`grep -i moe` returns nothing) and `POST /props` options are "None yet" (`README.md:1050-1056`). Cache size is a start-time flag only. | `grep -rn -i moe tools/server/*.cpp` → empty; `README.md:1050` | Managed subprocess of stock `llama-server`, one per model. Steering = restart with a new plan, preserving prompt cache through `/slots/{id}?action=save|restore`. Observation = `/health`, `/models/sse`, `/metrics`, plus OS-side process footprint. The only engine change worth proposing upstream is a read-only MoE cache stats block (hits, misses, bytes read, resident slots) in `/metrics`; design the stats schema so that field is optional. | M | CONFIRMED |
| ARC-5 | P1 | "Memory" is undefined, and the planner's honesty depends on it. RSS, wired memory, macOS phys_footprint (what jetsam acts on) and page cache differ by gigabytes when experts are mmap'd or pread into a host cache; #33248's own table shows `mmap -> device` at 24.73 GiB RSS against 10.10 GiB for pread. The owner's machine, sampled read-only during this review, reported `kern.memorystatus_vm_pressure_level: 2` and `vm.swapusage … used = 17773.69M` of 18432M: the target user's 24 GB Mac may not have 8 GB to give. | `sysctl kern.memorystatus_vm_pressure_level vm.swapusage` (output above); #33248 body | ADR before code: the budget is phys_footprint of the engine process, measured, not RSS and not the flag value. The planner reads free and compressible memory and pressure level, and refuses or warns when the requested budget is not available now. | S (ADR) + M (probe) | CONFIRMED (facts) / design PLAUSIBLE |
| ARC-6 | P1 | "A small patch that could go upstream" conflicts with both upstream policy and the owner's workflow. llama.cpp `AGENTS.md`: fully autonomous agents must not contribute (line 54); agents must not write PR descriptions or reviewer replies (line 95); no changes too large for the contributor to fully review (line 98); AI use must be disclosed with `Assisted-by:` (lines 46, 96). `CONTRIBUTING.md:15`: undisclosed AI use may get the account banned. The owner's harness forbids AI attribution in git history and the implementation model is autonomous sessions; C++ is not the owner's main language. | Clone `AGENTS.md:46-99`, `CONTRIBUTING.md:13-27` | If any upstream contribution is planned, it needs an explicit per-repo exception to the no-attribution rule, the owner must personally understand and defend every C++ line and write all PR text. Otherwise plan for zero upstream contributions and zero engine patches. | S | CONFIRMED |
| ARC-7 | P1 | A carried delta lands on the hottest upstream files. Since 2026-10-01: 69 commits touch `src/llama-graph.cpp`, 65 touch `ggml/src/ggml-metal/`, and `src/llama-moe-cache.cpp` had 10 commits in seven weeks. #23440 is +824/-69 over 24 files, open six months, already conflicting again. | `gh api "repos/ggml-org/llama.cpp/commits?path=…&since=2026-10-01T00:00:00Z&per_page=100" --jq length` → 69, 65; per-file history of `llama-moe-cache.cpp` → 10 | If a patch is unavoidable: `engine/UPSTREAM` (pinned SHA) + `engine/patches/NNNN-<upstream-pr-number>.patch`, applied at build time, rebuilt weekly in CI against latest master; each patch is dropped when its PR merges. Never a long-lived fork branch, never a submodule pointing at a fork. | M | CONFIRMED |
| ARC-8 | P1 | "One binary through Homebrew" is a UX promise, not an architecture requirement, and the single-file route is the costly one. Node SEA is "Stability: 1.1 - Active development", `--build-sea` exists since v25.5.0, native code must be written to a temp file before `dlopen`; the owner's local Node is v22.23.2 (no `--build-sea`). Bun `--compile` embeds files (`with { type: "file" }`) but an embedded executable must still be extracted to disk to be spawned; codesign needs Bun ≥ 1.2.4. Deno `compile` offers `--include` and a self-extracting mode with ad-hoc signing. Homebrew-core already ships `llama.cpp` v1.1.0 (bumped 2026-11-25) with bottles for arm64 Tahoe/Sequoia, which contains the moe-cache flags. | <https://nodejs.org/api/single-executable-applications.html> (v26.13.1 doc); Bun executables doc (fetched 2026-11-26, lines 740-800, 922, 1180-1223); <https://docs.deno.com/runtime/reference/cli/compile/>; `gh api repos/Homebrew/homebrew-core/contents/Formula/l/llama.cpp.rb` | Tap formula `flamingo` with `depends_on "llama.cpp"` and a TS CLI (plain Node bundle or a Bun-compiled binary). Engine binary stays external and is discovered plus capability-probed at start. A self-built engine only if ARC-7's patch queue is non-empty, then as a separate keg-only formula. | S–M | CONFIRMED |
| ARC-9 | P1 | Parallelism is not the bottleneck. The critical path (does the engine hold the speed inside the budget) is serial measurement on one machine; the TS work is small (estimate below 150 Opus hours for the MVP). Starting six parallel packages before Phase 0 produces code that the Phase 0 result may delete. | Reasoned from ARC-1..3 | Phase 0 is one session plus the owner. After GO, freeze the contracts package first (one session), then fan out to at most four disjoint packages (§5.3). | — | PLAUSIBLE |
| ARC-10 | P1 | Parity criterion is ill-posed. Phase 0 asks for "identical output at temperature 0"; upstream's own moe-cache parity test accepts NMSE ≤ 1e-4, and `--moe-cache-cpu-share` computes some experts on the CPU, which changes float summation order. Bit identity across cache configurations is not promised by upstream. | `tests/test-llama-archs.cpp:1555` (NMSE > 1e-4 fails); `docs/moe-cache.md` | Define parity with QA: greedy token match over N tokens on a fixed prompt set plus a logit NMSE bound and perplexity delta, per configuration. Reuse `test-llama-archs` for engine-level parity; the product repo tests only that its plans map to configurations upstream already tests. | S | CONFIRMED |
| ARC-11 | P2 | Component 2's profile format is already proposed upstream: #30594 adds `--moe-cache-profile <file.strp>` (pre-populate the cache from offline routing statistics) and `--moe-cache-audit <file.jsonl>`, +2315 lines over 27 files, open, review required. | `gh pr view 30594 --repo ggml-org/llama.cpp` | Do not design a profile file format now. Wait for upstream to settle one; until then a profile is a planner input (expected miss-rate curve), not an engine input. | — | CONFIRMED |
| ARC-12 | P2 | The predictive half of the planner exists upstream in Python: `moe-cache-tune.py` runs six timed server starts, fits upload and CPU speeds, replays routing through a copy of the cache logic and recommends arguments (`docs/moe-cache.md`, "Picking the arguments"). Known bug class: under-reporting free VRAM with a draft model (#31911). | Clone `docs/moe-cache.md`; `gh search issues "moe-cache-mib"` | Port its model to the TS planner (or shell out to it during Phase 0) instead of inventing one; extend it with the host tier and the footprint budget. | M | CONFIRMED |
| ARC-13 | P2 | TypeScript is chosen for the owner, and that is acceptable only because the control plane is thin. The parts that touch macOS (pressure notifications, `os_proc_available_memory`, phys_footprint, Metal working-set limits) have no Node API; TS must shell out to `sysctl`/`vm_stat`/`ps` or ship a small Swift helper. The most leveraged alternative is not another language for the control plane but a C++ change upstream: extend `--fit` to model host memory and accept a total budget. That would make most of flamingo unnecessary. | `README.md:2235`; reasoned | Keep TS, but put every OS probe behind a `HostProbe` port with a shell-out adapter first; decide on a Swift helper only if polling proves too coarse. Record the "upstream `--fit` budget" alternative in ADR-1 as the option rejected or chosen. | — | PLAUSIBLE |

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| llama.cpp RFC #23324 not merged | `gh api graphql` on the discussion | Confirmed: 7 upvotes, 5 comments, no answer, last update 2026-09-21. But the work moved to PR #23440 (opened 2026-05-20, rewritten 2026-11-14 on `llama_moe_cache`) and the baseline missed it. |
| PoC "needs `--no-mmap --no-warmup`" | #23440 comments and body | True of the June version (`--moe-n-slots`, `--moe-n-layers`); the current version uses `--moe-cache-mib`. |
| PoC numbers 38.1 / 27.5 / 22.1 / 12 tok/s | #23440 body (current) | Superseded: vanilla 41.9 t/s; 30.0 t/s at 9.4 GiB peak RSS; 25.9 at 7.1 GiB; 15.7 at 4.3 GiB (M3 Pro 36 GB, Qwen3-30B-A3B Q6_K). Not reproduced. |
| "Whether the PoC code is public, builds and applies to master" (baseline §6) | `gh pr view 23440 --json mergeable` | Public; `CONFLICTING` with master on 2026-11-28; maintainer declined the Metal-specific approach. Built nothing. |
| "Not checked: whether llama.cpp RFC moved after May 2026" (baseline §3) | Merged PR search | It moved a lot: upstream moe-cache since 2026-10-07; generic disk tier #33248 (draft, mergeable) since 2026-11-28; profile prefilling #30594 open. |
| Expert pager is "a small patch" | #23440 +824/-69, 24 files; #33248 +605/-31, 16 files; #29887 +761/-18 | Not small by llama.cpp's rule: the bot flagged #23440 "Large PR: requires prior discussion". |
| llama-server: OpenAI API | `README.md:9, 1369-1828` | Confirmed (chat, completions, responses, embeddings, token counting). |
| llama-server: Anthropic API | `README.md:10, 1845-1903` | Confirmed `/v1/messages` with SSE and `/v1/messages/count_tokens`; "no strong claims of compatibility". |
| llama-server: Hugging Face download | `README.md:104-106, 2526` | Confirmed `-hf user/model[:quant]`, `POST /models`, `DELETE /models`. |
| llama-server: multi-model | `README.md:2071-2236` | Confirmed router mode, presets INI, LRU unload by count and by device memory margin. |
| llama-server: slots, metrics | `README.md:1098, 1246-1312` | Confirmed; `/metrics` behind `--metrics`, no MoE cache metrics. |
| llama-server: memory flags | `README.md:79-91`; `common/arg.cpp:2666-2680, 2735-2771` | `-ot`, `-cmoe`, `-ncmoe`, `--fit`/`--fit-target`/`--fit-ctx`, `--load-mode mmap|mlock|mmap+mlock|dio`, `--moe-cache-mib`, `--moe-cache-cpu-share`. |
| "One binary through Homebrew" is feasible | Homebrew-core formula | `llama.cpp` v1.1.0 is in homebrew-core with arm64 bottles; a tap can depend on it. |
| Ollama / LM Studio expert offload | `gh search issues --repo ollama/ollama "moe cache"` and `"expert offload"` | No results; not verified for LM Studio. Inheritance via llama.cpp remains PLAUSIBLE. |

## 5. Changes to the proposal

### 5.1 Edits to baseline §4

1. **Component 1 → "Engine: stock upstream `llama-server`".** Replace "Expert pager in
   llama.cpp (C++), a small patch" with: use Homebrew `llama.cpp`; carry at most one patch,
   which must be an open upstream PR (today #33248), through a patch queue (ARC-7); target
   zero patches. No fork.
2. **Component 2 → planner input only.** Hot-expert profiles feed the planner's miss-rate
   estimate. Engine-side warm start waits for an upstream format (ARC-11). Prerouter stays
   out of scope.
3. **Component 3 → "Planner + supervisor", off the data path.** Hardware probe, budget plan,
   engine launch, pressure supervision, benchmark. Delete "OpenAI- and Anthropic-compatible
   API" and "model download" from the control plane's scope: `llama-server` serves them.
4. **Component 4** stays; parity is redefined with QA (ARC-10) and reuses upstream tests.
5. **Phase 0** is rewritten per ARC-3. Add a kill criterion: if stock upstream already
   meets 15 tok/s at 8 GB on the M5, the product is only the planner, and the owner should
   decide whether that is worth a separate project or an upstream `--fit` contribution.
6. **Risks:** "commoditisation if llama.cpp merges paging" is no longer a risk but the
   current state; replace it with "upstream adds a host-memory budget to `--fit`".

### 5.2 Engine contract (minimum, versioned, in `packages/contracts`)

- `EngineLaunchSpec`: engine path, pinned engine version, argv (derived from a plan, never
  hand-built elsewhere), env, port, model reference, `planId`.
- `EngineCapabilities`: parsed once from `llama-server --help` and `/props`; which flags
  exist (`--moe-cache-mib`, `--moe-cache-host-mib`, `--fit`), API routes, version. Unknown
  capability → the planner falls back, never guesses.
- `EngineStats` (sampled, 1 Hz): from `/metrics` (tokens, seconds, busy slots), process
  phys_footprint and RSS from the OS, page-in rate, optional `moeCache` block (absent today).
- `EngineEvent`: `starting | loading(progress) | ready | degraded(reason) | exited(code)`,
  from `/models/sse`, `/health` and the process handle.
- `BudgetPlan`: inputs echoed, per-component memory estimate with ranges (dense weights,
  device expert cache, host cache, KV, compute buffers, overhead), engine args, predicted
  decode/prefill tok/s ranges with the model used, warnings, `refused` with reason.
- `HostReport`: chip, RAM, memory available now, pressure level, swap in use, measured
  sequential read bandwidth of the model's volume.

### 5.3 Repository shape and ownership

```
packages/contracts     Zod schemas above; HOT, one owner, frozen after ADR-4
packages/planner       pure functions: (ModelMeta, HostReport, Budget, Profile?) -> BudgetPlan
packages/gguf-meta     read GGUF header/tensor sizes (no weights)
packages/host-probe    port + macOS shell-out adapter (sysctl, vm_stat, ps)
packages/engine        EnginePort; adapters: llama-server subprocess, FakeEngine
packages/supervisor    state machine: run, watch, re-plan, restart with slot save/restore
packages/bench         tok/s-at-X-GB and parity harness (nightly, real engine)
apps/cli               commander/yargs surface; HOT command registry, one owner
engine/                UPSTREAM pin, patches/ (empty target), build script
```

Hot files, one session at a time: `packages/contracts/**`, root `package.json` and lockfile,
`apps/cli` command registry, `engine/UPSTREAM`, CI workflow and gate script. Everything else is
disjoint after the contracts freeze: planner, gguf-meta, host-probe and engine adapter can run
as four parallel sessions; supervisor and bench depend on them and come second.

### 5.4 Testing without a 20 GB model

- **FakeEngine**: a small HTTP server implementing `/health`, `/props`, `/v1/models`,
  `/metrics`, `/models/sse` and a deterministic streaming chat, with knobs for slow load,
  crash, OOM exit and degraded tok/s. All supervisor tests run against it.
- **Recorded fixtures**: responses captured once from real `llama-server` (pinned version),
  replayed as contract tests; a nightly job re-records against the current Homebrew engine
  and fails on schema drift.
- **Planner**: table and property tests over `HostReport` fixtures (8/16/24/32 GB, pressure
  levels) and `ModelMeta` fixtures extracted from real GGUF headers (headers only, kilobytes).
- **Tiny real MoE**: the engine parity layer is upstream's `test-llama-archs` (random GGUF in
  process). For an end-to-end smoke test, a small public MoE GGUF in the low gigabytes is
  enough; its choice belongs to MLR.

### 5.5 The planner: inputs, outputs, failure modes

Inputs: GGUF metadata (layers, experts, experts used, bytes per expert per layer, dense bytes,
KV bytes per token), `HostReport`, the user budget and context, optional profile (miss rate as
a function of cache size), `EngineCapabilities`. Outputs: `BudgetPlan` as above.

Failure modes the design must name: (a) budget below the floor: dense weights + KV + compute
buffers + one ubatch's distinct experts (#23440 notes "the cache must fit all distinct
experts selected by a single ubatch"), so a larger `-ub` for prefill raises the floor and
prefill speed and budget trade against each other; (b) budget not available now (pressure,
swap; ARC-5); (c) disk tier slower than measured (other I/O, thermal), so predictions must be
ranges and re-measured after start; (d) the OS compresses or swaps the host cache, which shows
as page-ins and a tok/s collapse; the supervisor then re-plans smaller and restarts with slot
save/restore; (e) engine version without a needed flag, so the plan is refused with a clear
message rather than silently degraded. Honesty rule: every run prints plan vs measured
footprint and tok/s, and the benchmark publishes both.

### 5.6 ADRs before code, and what can wait

Before code: ADR-1 engine sourcing (stock / patch queue / fork / upstream `--fit` extension),
ADR-2 process boundary and "off the data path", ADR-3 definition of the memory budget,
ADR-4 engine contract and its versioning, ADR-5 distribution (tap + external engine),
ADR-6 parity definition (with QA). Can wait: profile format, prerouter, multi-model router
use, GUI, CUDA/Vulkan, telemetry, Swift helper, single-file packaging.

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| ARC-F1 | `flamingo plan <model> --mem 8G`: dry run that prints the memory breakdown, engine args, predicted tok/s range, or a refusal with the reason | Answers "will this fit and how fast" before a 20 GB download or load | M | Prediction accuracy | Must |
| ARC-F2 | `flamingo run`: launch and supervise stock `llama-server` from the plan; clients use its port directly | One command, standard APIs, no proxy to break | M | Upstream flag churn | Must |
| ARC-F3 | Plan-vs-actual report: measured phys_footprint and tok/s against the plan on every run | Keeps the core promise honest; feeds the planner | M | macOS metric access from TS | Must |
| ARC-F4 | `flamingo bench`: reproducible "tok/s at X GB" plus parity against vanilla on a fixed prompt set | The public benchmark and the correctness gate in one tool | M | Run-to-run variance on one machine | Must |
| ARC-F5 | Pressure supervisor: watch pressure level and page-ins, re-plan smaller, restart with slot save/restore | IDE and browser keep running; no thrash | M | Restart latency, lost KV on big contexts | Should |
| ARC-F6 | Homebrew tap formula depending on homebrew-core `llama.cpp` | Install in one line, no Python | S | Formula version drift | Must |
| ARC-F7 | Engine capability probe and version pin with clear refusal on mismatch | Survives weekly upstream releases | S | Help-text parsing brittleness | Should |
| ARC-F8 | `--moe-cache-host-mib` support once #33248 merges (or as the single carried patch) | Unlocks the disk tier inside the budget | S–M | PR may change or not merge | Should |
| ARC-F9 | Profile-informed planning (miss-rate curve from a recorded run) | Better predictions for small budgets | M | Gains unproven (MLR) | Could |

## 7. Questions

For the owner:
1. If Phase 0 shows stock upstream already meets the target, do you still want a separate
   product, or would an upstream `--fit` host-memory budget (C++, your name on it) serve the
   reputation goal better?
2. Will you grant an explicit exception to the no-AI-attribution rule for llama.cpp
   contributions, as its `AGENTS.md` requires? If not, the plan must assume zero upstream PRs.
3. Is the M5 24 GB, which reported memory pressure level 2 and about 17.7 GB of swap in use
   during this review, representative of the target user, or do you size for a quiet machine?

For other roles:
- **INF:** On Apple Silicon unified memory, does a separate device expert cache (a copy in the
  same RAM) beat letting Metal read mmap'd host experts directly, and what does #33248's
  synchronisation overhead cost at an 8 GB budget on an M5?
- **PRD / RED:** With upstream shipping the pager and four wrappers already chasing
  `--moe-cache-mib auto`, is a planner-plus-benchmark tool a product, or is the honest
  benchmark alone (a published "tok/s at X GB" table for Macs) the better reputation vehicle?
- **QA:** What parity definition do you accept given upstream's NMSE 1e-4 threshold and
  CPU-share paths that change summation order?
- **REL:** Can a tap formula that depends on homebrew-core `llama.cpp` stay green when that
  formula bumps weekly and flags change, or must the engine be pinned in a keg-only formula?
