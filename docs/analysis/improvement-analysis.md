# Improvement analysis — from v1 to concept v2

> Input: the [role reviews](role-reviews-2026-11-26/README.md), the
> [joint session](role-reviews-2026-11-26/11-joint-session.md) and the
> [synthesis](role-reviews-2026-11-26/12-synthesis.md). Output: what changes in the proposal,
> why, and how. The feature cut is in [mvp-features.md](mvp-features.md).
>
> Working name: `memfit` (decision D3 pending). The repository folder keeps its current name
> until the owner decides.

## 1. The improved proposal in one paragraph

`memfit` tells a developer with a 16–24 GB Apple-silicon Mac which local coding model will
run on it, how fast, and at what real memory cost, with the IDE, Docker and browser still
open. It measures every engine the same way. It has no engine of its own. It ships in three
layers:

- `bench` is the neutral measurement, with a public results table.
- `plan --mem N` is a deterministic recommendation from measured rows. It may recommend a
  competitor.
- `run` / `serve` / `connect` supervises stock `llama-server` behind a secure local listener
  and wires up two coding agents. This layer is built only after the quality gate passes.

Engine work goes upstream to llama.cpp, written by the owner.

## 2. What changes, component by component

| v1 component | v2 decision | Why (finding) | How |
|---|---|---|---|
| 1. Expert pager in a llama.cpp fork (C++) | **Removed.** Use upstream `--moe-cache-mib` now and `--moe-cache-host-mib` (#33248) when it lands. | S-1, S-3, S-7, S-17; CP2 | No C++ in the repository. Engine improvements go upstream as owner-written issues and at most one small PR (CP3). The pager is reopened only by the three CP2 criteria. |
| 2. Learned placement (profiles, prerouter, adaptation) | **Removed** from the product | S-8; CP4; SEC-9 privacy | A Phase 0 research script captures routing traces and replays them offline. It is the evidence for CP2 criterion 2. Traces stay local. |
| 3. TS control plane (API, scheduler, model store) | **Narrowed** to listener + supervisor + plan | S-11, S-12 | No re-implemented inference API. A streaming proxy in front of `llama-server` on a UNIX socket, with token, Host/Origin allow-lists and loopback only. |
| 4. Correctness gate ("identical output") | **Redefined** as a tolerance mode | S-5; QA-1, INF→QA | Bit-exact within the same path and batch size. Across paths: top-1 agreement, KL and PPL delta, bounded by the A/A distance. The parity column in `bench` reports it for every engine. |
| 5. Headline "30–125B at ≥ 15 tok/s in 8 GB" | **Replaced** by one outcome promise and a relative headline | S-7, S-10; CP6 | The promise: "know before you download". Headline rows are relative: engine X vs engine Y, same cap, same Mac. Absolute numbers stay in the table. The model class is 30–35B-A3B. |
| 6. Phase 0 "reach 15 tok/s at 8 GB" | **Replaced** by kill experiments with numeric gates K1 / K2 / K3 | S-3; CP10 | §5 below. |
| 7. One signed binary via Homebrew | **Replaced** by a pure-JS tap formula over brew `llama.cpp` | S-13; CP5 | esbuild bundle, `depends_on "node"`, `depends_on "llama.cpp"`, sha256 plus provenance attestation. Nothing of ours to sign. |
| 8. Name `flamingo` | **Renamed** after a collision check | S-16 | `memfit` is the first choice and `spillbench` the fallback (D3). |
| 9. Parallel Opus sessions from day one | **Sequenced**: Phase 0 serial, then contracts, then parallel waves | S-15; CP9 | [ROADMAP.md](ROADMAP.md). |
| — (missing in v1) | **Added:** licence/reuse policy | S-9 | An ADR, plus a rule for every session: no reading competitor source in the working tree, cite only public behaviour, and keep MIT/Apache notices for any reuse. |
| — (missing in v1) | **Added:** verified downloads, licence-aware catalogue, no telemetry | SEC-F2..F4 | Pinned revision and SHA-256, atomic rename, safe paths, `--offline`, every network call documented. |
| — (missing in v1) | **Added:** a quality experiment as a gate before product code | S-6; CP7 | K2: paged 35B vs the best dense model in the budget, with about 100 paired coding tasks. |

## 3. Improvements beyond the joint session

The panel agreed on direction. These are gaps the coordinator found when turning the v2
decisions into an architecture. Each one becomes a story or a Phase 0 item.

### I-1. Measuring macOS memory from TypeScript with no native code of ours

**Problem.** The metric needs three things that are awkward from TypeScript:

- the CP6 metric needs `phys_footprint` at 10 Hz;
- it needs the file's resident pages (`mincore`);
- `bench --enforced` needs wired memory.

Node has no API for any of them, and a native addon would put signed native code back into
the release, which CP5 removed. The panel did not say how to get these numbers.

**Change.** Use only programs that Apple or Homebrew already ship, and treat each as a
Phase 0 feasibility item:

| Need | Candidate 1 | Candidate 2 | Fallback |
|---|---|---|---|
| `phys_footprint` per process tree | `/usr/bin/footprint` in sampling mode on our own user's processes | `top -l 0 -s 0 -stats pid,mem` streaming (`mem` is `phys_footprint`) | 1 Hz `ps -o rss`. Rows are marked `rss-proxy` and can never be headlines. |
| Resident pages of the model file | `vmtouch` (Homebrew), which uses `mincore` | — | Row marked `residency-unknown`. Cold state cannot be verified, so the row is not cold. |
| Cold state without `sudo purge` | `vmtouch -e <file>` (evict one file) | `sudo purge` run by the user | — |
| Wired ballast for `--enforced` | Stock `llama-server --mlock` on a filler GGUF of the needed size, a stock binary we already depend on | `vmtouch -l` (lock pages) | Row is "unenforced, N GB free" (CP6). |
| Memory pressure and swap | `memory_pressure -Q`, `sysctl vm.swapusage`, `vm_stat` | — | — |

**Checked on the owner's Mac (2026-11-28, no install):**

- `/usr/bin/footprint` exists. It has `--sample <secs>`, `--sample-duration`, `-p <pid>` and
  `-j <file>` (JSON output).
- `vmtouch` 1.3.1 (BSD-3-Clause) is in homebrew-core.
- `vm.user_wire_limit` is 19,585,050,869 bytes (about 18.2 GiB of 24 GiB), so a 12 GB
  unprivileged wired ballast is within the limit.
- homebrew-core `llama.cpp` is at 1.1.0 and is not installed.

**How it is verified.** Phase 0 item P0-3 calibrates every candidate:

1. Load a known GGUF and check that the sampled footprint matches Activity Monitor within 2%.
2. Check that `vmtouch -e` brings residency to about 0%.
3. Check that the ballast shows as wired in `vm_stat` and is not swapped.

If a candidate fails, the fallback label applies and the README says so.

### I-2. Engine adapters as data, not code

**Problem.** Adapters rot weekly (GTM-F2 risk), and each engine needs build steps that change.

**Change.** A bench adapter is a declarative recipe (JSON, schema in `contracts`) with these
fields:

- install hint;
- version probe;
- launch argv template;
- health URL;
- an OpenAI-compatible endpoint;
- optional metrics URL;
- licence.

`bench` drives every engine over HTTP (RED-F1). Only `llama-server` has a code adapter,
because only it is supervised by `run`.

**How.** Recipes live in `recipes/<engine>.json`. They are validated in CI and keyed by
engine version. Engine authors can correct their own recipe by pull request; this is the
dispute process GTM-F8 asks for.

### I-3. `plan` says "no data" instead of guessing

**Problem.** Thin data at launch gives poor advice (GTM-F6 risk), and predictions break on
unseen workloads (MLR-F2 risk).

**Change.** The ranking rule is deterministic and has three outcomes:

1. A measured row for this Mac class, model and budget. Show it.
2. Interpolation between two measured budgets of the same engine, model and Mac class.
   Labelled "interpolated" and never extrapolated.
3. Otherwise "no measured data". Print the memory breakdown from GGUF metadata and the
   `bench` command that would produce the row.

### I-4. Disk is the binding constraint on the owner's Mac

**Problem.** 52 GiB free, 13–17 GB of swap in use. K2 alone needs about 41 GB in two passes.

**Change.**

- One GGUF is shared by every engine that reads GGUF: colibrì `--mode link`, BigMoeOnEdge
  and llama.cpp use the same file.
- `models import --from ollama|lmstudio` links existing blobs instead of downloading them again.
- A free-space guard refuses a download that would leave less than 10 GiB free.
- The Phase 0 order is chosen to delete files between passes.

### I-5. The launch has to be citable

**Problem.** A bench without a page is a CLI nobody quotes (GTM).

**Change.** Committed rows generate a static page. Each row has a permalink, raw JSON, the
exact command, the engine version and a labels column (`enforced`, `rss-proxy`,
`simulated-16GB`, `interpolated`). The method and dispute document ships with the first
public row.

### I-6. Owner time is the real budget

**Problem.** The agents' time is cheap. The owner's time is not: the owner must click
`sudo purge`, keep the machine quiet, review merges, and write upstream posts in their own words.

**Change.** Every Phase 0 item says how much owner time it needs. Measurement runs are
batched into overnight windows under `bench.lock` and need one owner action at the start.
Upstream posts are drafted for the owner and never posted by a session.

### I-7. Scope discipline after K2

**Problem.** RED: `run` / `serve` / `connect` is v1's scope creep coming back.

**Change.** The post-K2 layer has a fixed cap:

- one supervised engine (stock `llama-server`);
- two agent recipes;
- one listener.

Anything else needs a new gate. If K2 fails, the post-K2 layer is not built, and the
project ships as `bench` + `plan` alone. This is a valid end state, not a failure.

## 4. Concept v2 in full

| Aspect | Decision |
|---|---|
| User | A developer on a 16–24 GB Apple-silicon Mac who wants a local coding model while normal work apps stay open |
| Promise | Know before you download: what runs on this Mac, how fast, at what real memory, measured the same way for every engine |
| Non-goals | Own engine or pager; learned placement; Linux/CUDA; GUI; cloud; telemetry; models without an Apache/MIT licence in the default catalogue |
| Commands, public launch | `bench`, `bench --enforced`, `plan --mem N`, `models` (verified pull, import, ls, rm), `doctor` |
| Commands, after K2 | `run` / `serve` (supervised stock `llama-server` behind our listener), `connect <agent>` and `connect --undo` |
| Engines benched | llama.cpp (brew and master, `--moe-cache-mib`), the #33248 branch, BigMoeOnEdge, colibrì dev Metal. Edge0 and Strata are Could. |
| Engines supervised | Stock `llama-server` from brew, within a probed version range |
| Models | Qwen3.6-35B-A3B (headline), Qwen3-Coder-30B-A3B (baseline, licence check), Qwen3.5-9B (dense reference) |
| Metric | CP6 / QA §5.3 only, with the measurement path of I-1 |
| Distribution | Own Homebrew tap, a pure-JS formula, provenance attestation |
| Upstream | The owner tests #33248 / #23440 on Apple silicon, posts `bench` JSON, writes at most one small PR |

## 5. Gates and dates

| Gate | Question | Pass | Decides | Date |
|---|---|---|---|---|
| P0-3 | Can we measure? | I-1 candidates calibrated, or fallbacks labelled | Whether any row can be a headline | 2026-12-06 |
| K1 | Does a stock engine pass? | CP10 engine gate | No engine work vs upstream campaign vs stop | 2026-12-10 |
| K2 | Is paged 35B worth it? | A ≥ B + 10 points, McNemar p < 0.05, wall-clock ≤ 3× | Build `run` / `serve` / `connect` or not | 2026-12-21 |
| Launch | Public `bench` + `plan` | ≥ 3 engines verified under the same cap, spread < 5%; method document done | — | after K1, no later than 2027-01-05 |
| K3 | Does anyone care? | 2 maintainers engaged; ≥ 5 outside reproductions and ≥ 200 stars in 21 days | Continue or archive | Hard stop 2027-01-15 + 30 days of no maintainer reply |

## 6. Remaining risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| `bench --enforced` is infeasible without privileges | Medium | I-1 fallbacks; unenforced rows are labelled and never headlines |
| #33248 merges and brew picks it up, so competitors converge and the table loses drama | High | This is the expected good outcome: the tool becomes the place that shows it. The relative headline still holds. |
| BigMoeOnEdge or Strata adds a neutral bench | Medium | Speed of launch; method document; recipes open to every engine |
| Weekly `llama.cpp` bumps break `run` | Medium | Version-range probe; nightly compat job; `brew pin`; keg-only pinned engine formula as a fallback |
| K2 fails (dense 9B within 10 points) | Medium | Publish it as a row. Ship `bench` + `plan` only (I-7). |
| Owner unavailable for serial runs | Medium | Overnight batches; one action per batch (I-6) |
| Contamination from competitor source read by sessions | Low | Licence ADR; competitor checkouts only in `_temp`, never in the repository; recipes cite public docs |

## 7. Open questions for Phase 0

1. Does `footprint --sample 0.1 -j` really reach 10 Hz without root for our own processes
   ("best effort" per its help)? If not, does `top -stats mem` hold up at 10 Hz?
2. Does `vmtouch -e` evict a 22 GB GGUF reliably on macOS 27, with residency then ≈ 0%?
3. Does `llama-server --mlock` on a filler GGUF wire 12 GB without root? The limit allows
   it; that does not prove the call succeeds.
4. Does brew `llama.cpp` 1.1.0 ship `--moe-cache-mib`? Which upstream build does it map to?
5. What A/A spread does the M5 show on decode and prefill with the 12 GB background load?
