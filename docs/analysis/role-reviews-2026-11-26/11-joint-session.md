# 11 — Joint session (2026-11-28)

> Part of the [role reviews](README.md). Inputs: the nine individual reports
> ([02](02-inference-systems.md) … [10](10-red-team.md)). Output feeds
> [12-synthesis.md](12-synthesis.md).

## 1. Method

The coordinator wrote a strawman **concept v2** from the points on which the nine reports
converged, and listed ten contested points (CP1–CP10). Every reviewer read the others'
verdicts and MVP tables, then answered each contested point (agree / disagree / amend), the
questions other roles had put to it in their §7, and what changed its mind, in at most 700
words.

**Disclosure.** INF, MLR, ARC and REL answered in the same reviewer sessions that wrote
their reports. The original sessions for **QA, SEC, PRD, GTM and RED were unavailable**
(a model rate limit). One stand-in reviewer answered for those five roles, strictly from each
role's own report plus the other reports, keeping the roles' distinct positions; facts it did
not find in the reports are marked PLAUSIBLE. Treat those five sections as faithful
extrapolations, not as independent second opinions.

### Concept v2 (the strawman put to the panel)

A TypeScript tool with no engine fork and no pager of its own:

1. Phase 0 kill experiments on stock engines: llama.cpp master with `--moe-cache-mib`,
   the #33248 branch, BigMoeOnEdge, colibrì dev Metal, and Edge0 `actual` where the model fits.
2. `bench` — neutral, reproducible "tok/s at X GB". It reports decode, cold prefill at 12k,
   warm TTFT, footprint including KV, a parity column and raw JSON, and marks runs INVALID.
3. `plan --mem N` — picks the best engine, file and flags from measured rows.
4. `run` / `serve` — supervises a stock `llama-server` child on a UNIX socket behind our own
   secure loopback listener.
5. `connect` — two coding-agent recipes with a tool-call smoke test.
6. Engine improvements go upstream as owner-written work. A pager of our own only if every
   kill experiment fails.

### New evidence from the session

| Fact | Source | Status |
|---|---|---|
| Draft PR #33248 (disk-backed host cache, `GGUF → host → device`, `--moe-cache-host-mib`) was opened 2026-11-28 by the author of the MoE-cache RFC, at a maintainer's request. It is +605/−31 across 16 files and touches nothing under `ggml/`. Its body discloses AI use. | `gh pr view 33248 -R ggml-org/llama.cpp` | CONFIRMED (coordinator) |
| #33248 on an M3 Pro 36 GB, Qwen3-30B-A3B Q6_K, `-ub 4`: no cache 42.37 t/s at 21.39 GiB RSS. With a full device cache, 23.07 t/s, so roughly 45% of decode is fixed synchronisation overhead. 18.39 t/s at 10.10 GiB RSS; 11.18 t/s at 6.11 GiB. `mmap → device`: 17.39 t/s at 24.73 GiB. | PR body | CONFIRMED (coordinator) |
| The author says #33248 is slower than the Metal-specialised #23440, "presumably due to the synchronization overhead". #23440 changes 10 files in `ggml/src/ggml-metal/`. | PR body; INF | CONFIRMED / per INF |
| INF retracts INF-12: Edge0 does publish M5 rows. With colibrì dev Metal and BigMoeOnEdge, the 15 tok/s bar is already passed by others. | INF joint answer | per INF |
| Free disk on the owner's Mac is 52 GiB (not 84 GB). The three-arm quality experiment needs about 41 GB of model files, so it must run in two passes. | coordinator `df`; REL | CONFIRMED |

## 2. Contested points and resolutions

### CP1 — Arbiter vs product

| Role | Position |
|---|---|
| INF | Agree. Neutral while rules are published and `run` launches only what measured rows pick. Neutrality ends the day we ship our own engine. |
| MLR | Amend. Neutrality is a property of the ranking rule. `plan` must be allowed to answer "use a resident model in Ollama". |
| ARC | Amend. Neutrality lives in the data. `bench` measures every engine; `run` supervises stock `llama-server` only. |
| QA | Amend. `bench` must not be able to see `run`. A canary must lose in `plan`: a deliberately slowed build. |
| SEC | Agree, if no third-party engine is ever exposed directly. |
| REL | Agree. `run` launches only engines the user installed from a public channel; other adapters are bench-only. |
| PRD | Disagree with bench-only. Users run `plan` + `run` + `connect` daily. |
| GTM | Amend. If `run` supports only `llama-server`, competitors read the table as marketing; then split the runner into another repo. `connect` is Could. |
| RED | Disagree. `run` / `serve` / `connect` are v1's scope creep returning; MVP = `bench` + `plan`. |

**Resolution.** One tool, in three layers with a one-way dependency: `bench` → `plan` →
`run`. Neutrality is enforced in four ways:

- `plan` is a deterministic, published function of committed raw rows. It can recommend any
  engine, including a resident model in another runtime, and prints that engine's command.
- `bench` has no code dependency on `run`.
- A QA canary (a deliberately slowed engine build) must lose in `plan`.
- The ranking rule is documented in the README.

`run` / `serve` supervises only engines that have a contract-tested adapter; in the MVP that
is stock `llama-server`. For every other engine `plan` prints the command.

Launch order: `bench` + `plan` first, publicly. `run`, `serve` and `connect` are built only
after the quality gate K2 passes.

**Recorded dissent:**
- RED would defer `run` entirely.
- GTM would split a `llama-server`-only runner into a separate repo.

### CP2 — An own pager or engine code, ever?

**Unanimous: no own C++ in the MVP.** MLR withdrew MLR-F1 and PRD withdrew PRD-F1 (Must). By
PRD's own kill rule K4 (drop the pager when upstream gets a disk tier), #33248 triggers that
drop early.

**Resolution — the pager is reopened only if all of the following hold:**

1. Every stock path fails the CP10 engine gate on the M5, cold and warm, beyond A/A noise,
   reproduced on another day. Stock paths are master, #33248, #23440, BigMoeOnEdge and colibrì dev.
2. Routing traces from those runs, replayed offline with no engine code, show a policy at
   least 10 hit-rate points better than stock at the same budget, and measured misses explain
   at least 30% of the tok/s gap (MLR).
3. The upstream path has stalled for at least 8 weeks, or upstream has declined it in writing
   (ARC/INF; REL asked for 90 days).

Even then the deliverable is one small upstream PR that the owner writes personally, never a
shipped fork.

### CP3 — Upstream contribution

**Unanimous on the role.** The owner:

- tests #33248 and #23440 on Apple silicon and posts the numbers;
- files issues with `bench` JSON attached;
- writes at most one small PR personally, which starts as an issue. Candidates are `F_NOCACHE`
  in the new pread path, or MoE-cache stats in `/metrics`.

Autonomous sessions never post to ggml-org. GTM rates owner-written Apple numbers on #33248 as
the project's best distribution channel.

**Open owner decision.** llama.cpp requires `Assisted-by:` disclosure, and #33248 itself
discloses AI use. The owner's rule is no AI attribution in git history. SEC and REL hold that
the owner's rule covers only the owner's own repos, and that in a foreign repo its policy wins. The
owner either writes upstream PRs without assistance or discloses.

### CP4 — Placement and profiles

| Role | Position |
|---|---|
| INF, ARC, REL, PRD, GTM, RED | Drop component 2 |
| QA, SEC | Disagree with keeping any form of it (privacy, non-transfer) |
| MLR | Amend: keep routing-trace capture and an offline replay that picks `--moe-cache-mib` per budget, scored on a holdout split. Drop shipped profiles, adapted profiles and the prerouter. Evidence: an adapted profile covers 74% on its own data and 17% on holdout. |

**Resolution.** No profiles, no prerouter and no placement code in the MVP. Trace replay
survives only as a Phase 0 research script, the evidence for CP2 criterion 2. It is not a
product feature. Traces are local, never uploaded and excluded from bug reports (SEC).

### CP5 — Distribution: what we ship and sign

**Resolution (REL lead, agreed by all who expressed a view):**

| Aspect | Decision |
|---|---|
| Channel | Own Homebrew tap (homebrew-core is closed to this). One-line install. |
| Artefact | Pure-JS formula: an esbuild-bundled CLI with `depends_on "node"` and `depends_on "llama.cpp"`. No native code of ours. |
| Signing | Nothing of ours to sign; Homebrew-built arm64 binaries are ad-hoc signed. Notarisation (SEC-F5) drops from Must to Could; the $99/yr membership is only needed for a browser-downloaded binary. |
| Integrity | Release sha256 plus a build-provenance attestation. |
| Engine version | Startup probe (`--version`, `--help`, `/props`) against a supported range. Outside the range, refuse to start. |
| Compatibility | A nightly hosted job installs the current brew `llama.cpp` and runs the contract tests. User workaround: `brew pin llama.cpp`. |
| Single binary | Rejected. Bun, SEA or Deno would force a re-release for every runtime CVE; with a formula dependency, Homebrew patches `node`. |
| Engine sandbox | `sandbox-exec` profile for the engine child: Should, unverified. |
| Security SLA | An upstream security fix in the supported engine range is bumped within 72 h, or the release notes say so (SEC). |
| CI | No self-hosted runner on the laptop, because fork PRs would execute on it. Metal runs locally under `bench.lock` and commit their result JSON. |

**Recorded tension.** INF wants a pinned engine tag so that parity hashes stay stable. ARC
and REL accept the brew range. Resolution: bench rows and parity goldens are keyed by engine
version. If weekly bumps break plans, a keg-only `<name>-engine` formula follows: a pinned
upstream tag with zero patches.

### CP6 — The memory metric

**Resolution: QA §5.3 is the only definition of "X GB"** (it merges INF-4 and ARC-5):

- **Claim.** Peak of the summed `phys_footprint` of every product process, plus the model
  file's resident pages, is at most X GiB. Product processes are the engine tree, the
  supervisor and the listener. Resident pages are measured with `mincore`. The claim holds at
  a stated context (8K and 32K) with KV included, sampled at 10 Hz or faster.
- **Clean run.** Swap delta 0. Memory pressure normal, sampled at 1 Hz. Compressor delta
  reported.
- **Cache states:**

  | State | Meaning |
  |---|---|
  | cold | Page cache purged and a new process. Residency ≈0% is verified by `mincore`. |
  | warm | Steady after N tokens. |
  | uncached | Only for engines with `F_NOCACHE`. |
  | reference | Fully resident. |

- **Enforcement.** A wired-memory ballast, in `bench --enforced` only and never in `run`. It is
  untested and is a Phase 0 item. Any row without it is labelled "unenforced, N GB free" and
  cannot appear in a headline (GTM).
- **Privilege.** No `sudo` at runtime and no privileged helper (SEC). The cold state asks the
  user to run `sudo purge` and verifies it via `mincore`. If the ballast cannot run
  unprivileged, the row is unenforced.
- **Headline.** Relative: engine X vs engine Y under the same cap on the same Mac. Absolute
  numbers stay in the table (GTM).

### CP7 — Quality experiment

**Resolution: one experiment, and it is gate K2.** All three arms use Qwen3.6-35B-A3B
(Apache-2.0):

| Arm | File | Budget | Role |
|---|---|---|---|
| A | UD-Q4_K_M, paged | 8 GB and 12 GB | candidate |
| B | Best dense model resident in the budget (default Qwen3.5-9B Q4, about 6 GB) | same | margin reference |
| C | UD-IQ3_XXS, resident (13.2 GB) | 16 GB reference only (QA: it cannot be resident at 8 or 12 GB) | segment check |

- **Tasks.** About 100 paired TS/Node coding tasks at temperature 0 (RED: 40 unpaired tasks
  put a 10-point margin inside the noise). Plus a tool-call slice and perplexity/KL where a
  reference fits on disk.
- **Pass.** A ≥ B + 10 points with McNemar p < 0.05, and A's median wall-clock ≤ 3× B's (PRD).
  A vs C is reported: if C is within noise of A, the segment narrows to 16 GB Macs and loaded
  24 GB Macs (PRD/MLR).
- **Cost.** 30–40 h of serial machine time (QA; PLAUSIBLE). Disk: two passes, first A + B,
  then delete B and run A + C (REL).
- **What K2 gates.** `run`, `serve` and `connect`. It does not gate `bench` + `plan`: "at
  8 GB the dense 9B beats the paged 35B" is itself a publishable row (GTM).

### CP8 — Models and hardware

**Resolution:**

- **Models.**
  - Headline: Qwen3.6-35B-A3B (Apache-2.0).
  - Reproduction baseline: Qwen3-Coder-30B-A3B. Its licence must be verified at the pinned revision.
  - Later: Gemma-4-26B-A4B, after a licence check.
  - The default catalogue and any headline use Apache/MIT models only (SEC-10). Edge0
    weights, the qwen-community-1.0 models and Kimi-K3 are allowed only as bench rows with a
    licence notice. Coarse MoE models are avoided.
- **Hardware.** The 24 GB M5 decides Phase 0. A ballasted run on it is labelled "simulated
  16 GB" and is used for Phase 0 decisions only. A public 16 GB claim needs a real 16 GB
  machine (RED) or at least 5 community reproductions with raw JSON (PRD/GTM).

**Owner decision.** Whether to borrow or buy a 16 GB Mac.

### CP9 — Parallel build

**Resolution (ARC lead, agreed by all):**

| Stage | Sessions | Content |
|---|---|---|
| Phase 0 | 1 + owner, serial, under machine-wide `bench.lock` | Kill experiments K1, K2; ballast; A/A calibration |
| Wave 0 | 1 | ADRs; frozen `packages/contracts`: LaunchSpec, Capabilities, Stats, Event, BudgetPlan, HostReport, BenchRecord, and the row JSON schema. Every package skeleton, workspace manifests, CI and the gate script, so later sessions never touch root files. |
| Wave 1 | up to 5 in parallel | (S1) `bench`; (S2) `engine-llama` + `engine-fake`; (S3) `host-probe` + `footprint`; (S4) `planner` + `gguf-meta`; (S5) `gateway` (the SEC listener + streaming proxy) |
| Wave 2 | 2–3 | `supervisor`, the `apps/cli` registry with a single owner, packaging and the tap |

- **Hot files.** Contracts, the root manifest and lockfile, the CLI registry, CI and the gate
  script. A contract change is its own blocking item.
- **Gates.** The per-merge gate runs on FakeEngine only. Metal runs are nightly, serial and
  under the lock.
- **Merging rows.** No measured row produced by a parallel session enters `plan` until it has
  been re-measured under the lock.
- **Session cap.** PRD caps parallel sessions at 4. ARC's plan uses 5 disjoint paths, and the
  cap is a scheduling choice.

### CP10 — Kill rule

**Resolution: merged gates.**

**K1 — engine gate (decides "no engine work"):**

- **Setup.** M5 24 GB, Qwen3.6-35B-A3B UD-Q4_K_M, 12 GB of background load, footprint
  ≤ 8.0 GiB by CP6 with a clean swap under ballast.
- **Decode.** Median ≥ 15 tok/s and minimum ≥ 13.5 at 8K context; ≥ 10 tok/s at 32K.
- **Cold prefill.** ≥ 100 tok/s on a 12k prompt. This is the engine bar.
- **Parity.** Per QA tolerance mode: bit-exact within the same path and batch size; top-1
  agreement, KL and PPL delta across paths, bounded by A/A distance.
- **Reproduction.** Within ±10% on another day. INVALID runs never count.

**K1 outcomes:**

| Result | Action |
|---|---|
| Any stock engine passes | No engine work; the product is `bench` + `plan` (+ `run` after K2) |
| Only an upstream branch passes | Upstream campaign: test, report, wait (RED option D) |
| Master is within 30% of the gate | Wait for upstream (RED K3) |
| Decode holds but prefill < 30 tok/s at 4K | Prefill is the open problem; it goes upstream (#25294), not to a pager |
| Nothing passes | Publish the numbers; check the CP2 reopen criteria; otherwise stop |

**Product bar for `run` / `connect` (PRD).** Cold prefill ≥ 150 tok/s on 12k, or warm TTFT
≤ 5 s at 16k context. If only prefill fails, retry at 12 GB.

**K2 — quality.** CP7, by 2026-12-21.

**K3 — demand:**

- The method is shown to 2 maintainers: llama.cpp's moe-cache owners and one competing engine.
- The cap is verified for at least 3 engines with spread < 5% (GTM).
- After launch, ≥ 5 outside reproductions and ≥ 200 stars within 21 days (PRD). The hard stop
  is 2027-01-15.
- No maintainer reply and no outside reproduction within 30 days → stop (RED K7).

**Hard condition.** If anyone keeps a "product v1" as a contestant, it must reach 1.3× the
best competitor on the headline row (GTM).

## 3. Other directed answers worth keeping

| From → to | Answer |
|---|---|
| INF → QA | Slot remapping leaves `MUL_MAT_ID` numerics unchanged, but the Metal kernel choice depends on ubatch size, and pagers shrink ubatches (#33248 runs `-ub 4`). So "unpaged" means a full pool at the same ubatch, plus a check against vanilla resident at that ubatch. |
| INF → PRD | Cold 12k prefill at 8 GB on Apple is unmeasured. At ubatch 512, about 340 GB of expert reads gives 60–110 s. Layer-major prefill at ubatch 4096 cuts this to about 60 GB, 10–20 s of I/O (PLAUSIBLE). Strata's idea carries over (= #25294); its numbers do not. |
| INF → MLR | macOS cannot cap file cache per process. `F_NOCACHE` plus measured residency makes `--mem` real; mmap-only engines can only be measured. |
| MLR → INF | ClassLRU-type hit rate on coding at a 5–6 GB expert budget is about 60–70% (PLAUSIBLE). Misses are 215–310 MB per token, so 15 tok/s needs 3.2–4.6 GB/s of random reads. |
| MLR → PRD/RED | LRU beats static pinning because hot sets do not transfer. There is no measurement where a shipped hot set beats LRU by more than 10%. Exact lookahead is orthogonal and pays only with spare SSD bandwidth. |
| MLR → SEC | Expert histograms reveal language and topic (arXiv 2604.03592). Treat them as sensitive local data. |
| ARC → QA | Engine contract. Launch argv is built only by the planner, from probed capabilities. Health is `/health`; metrics are `/metrics` plus our footprint sampler. Events: `starting / loading / ready / degraded / exited(code, signal)`. Exit classes: clean, upstream error, jetsam SIGKILL, crash, timeout. The supervisor owns pressure-shrink, by re-plan and restart with slot save/restore. |
| ARC → SEC | Two processes. The engine child gets a scrubbed env (no `HF_TOKEN`) and listens only on a UNIX socket in a 0700 directory with a per-launch key. It runs without tools, MCP, RPC or router flags. The control plane does all downloads. |
| ARC → REL | Subprocess, not in-process libllama. The cache size is fixed when the context is created in libllama too, so in-process only saves the weight reload. |
| SEC → PRD | `connect` is acceptable with:<ul><li>a fixed list of known config files;</li><li>a dry-run diff, explicit consent and a backup;</li><li>an atomic write;</li><li>the token never in a world-readable file (Keychain or mode 0600);</li><li>`connect --undo`.</li></ul> |
| REL → QA | A weekly hosted job opens a bump PR on each llama.cpp tag and runs the CPU tier. A session reruns level 0 on the laptop, and the owner merges: about 30 min a week. |
| GTM, SEC → owner | Rename to a descriptive name. First choice `memfit`, fallback `spillbench`, after a collision check (PLAUSIBLE). |

## 4. Final votes on concept v2

| Role | Individual (v1) | Joint (v2) | Δ | Key condition |
|---|---|---|---|---|
| INF | NO-GO · 3 | CONDITIONAL GO · 5 | +2 | CP10 kill rule; CP6 metric fixed before any published row; no own C++ |
| MLR | CONDITIONAL GO · 5 | CONDITIONAL GO · 6 | +1 | CP7 gate before product code; no prerouter; profiles local |
| ARC | NO-GO · 3 | CONDITIONAL GO · 5 | +2 | Phase 0 first; no engine code in the repo; contracts frozen first |
| QA | CONDITIONAL GO · 5 | CONDITIONAL GO · 6 | +1 | §5.3 metric only; A/A first; INVALID pre-flight; FakeEngine per merge |
| SEC | CONDITIONAL GO · 6 | CONDITIONAL GO · 7 | +1 | Own listener; verified downloads; licence policy; no telemetry; 72 h bump SLA |
| REL | CONDITIONAL GO · 4 | CONDITIONAL GO · 7 | +3 | No engine binary of ours; engine version range; laptop never a CI runner |
| PRD | CONDITIONAL GO · 4 | CONDITIONAL GO · 5 | +1 | K1/K2/K3 before product code; one promise; `serve` + `connect` in MVP |
| GTM | NO-GO · 3 | CONDITIONAL GO · 6 | +3 | `bench` is the launch; enforced cap; neutral `run`; descriptive name |
| RED | NO-GO · 2 | CONDITIONAL GO · 4 | +2 | Phase 0 only first; MVP = `bench` + `plan`; real 16 GB machine before any 16 GB claim |
| **Mean** | **3.9** | **5.7** | **+1.8** | **9/9 CONDITIONAL GO** |

The panel moved from four NO-GO and five CONDITIONAL GO on v1 to a unanimous CONDITIONAL GO
on v2. The remaining spread (4–7) is about scope: RED and GTM want the bench alone first; PRD
wants the agent path in the MVP. It is not about direction. The resolution in CP1 (bench and
plan first, `run` / `connect` behind K2) is the coordinator's reconciliation of that spread.
