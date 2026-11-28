# MVP features — the top 20

> Input: the about 90 candidates in §6 / §8 of the nine [role reviews](role-reviews-2026-11-26/README.md),
> filtered through the [joint-session](role-reviews-2026-11-26/11-joint-session.md)
> resolutions and the [improvement analysis](improvement-analysis.md). Stories are in
> [ROADMAP.md](ROADMAP.md).

## 1. How the 20 were chosen

1. **Merge.** Candidates that describe the same thing became one feature. For example,
   `bench` appears as INF-F2, ARC-F4, QA-F6, PRD-F5, GTM-F1, RED-F1 and REL-F8.
2. **Drop.** A candidate was dropped if it needs engine code, a learned profile or a fork
   (CP2, CP4), or targets a platform the owner cannot test.
3. **Rank** by three tests, in this order:
   - Does a gate (P0-3, K1, K2, K3) or the public launch need it?
   - How many roles asked for it independently?
   - Can it be built and verified without the owner's Mac?

Effort is in Opus 5.5 hours: wall-clock hours of one autonomous session at the project's
gate standard. It excludes machine time for measurements.

**Layer** says when a feature is needed:

| Layer | When it is needed |
|---|---|
| **L0** | Needed by Phase 0 itself. Built first, as research-grade scripts that later harden into the package. |
| **L1** | Public launch of `bench` + `plan` |
| **L2** | Built only after K2 passes |

## 2. The 20

| # | Feature | What it does | Sources | Roles | MoSCoW | Layer | Est h |
|---|---|---|---|---|---|---|---|
| F01 | Memory sampler (CP6 metric) | Samples the summed `phys_footprint` of a process tree at 10 Hz via `footprint`, plus model-file residency via `vmtouch`, swap, pressure and the compressor. Emits the peak and a time series. Labels rows `rss-proxy` / `residency-unknown` on fallback (I-1). | QA-F5, RED-F2, GTM-F3, INF-F2, ARC-F3 | 5 | Must | L0 | 10 |
| F02 | Bench runner | Drives any OpenAI-compatible endpoint: decode at 8K / 32K, cold prefill on a 12k prompt, warm TTFT at 16k, sustained rate. N repetitions; median, minimum, spread. | INF-F2, ARC-F4, QA-F6, PRD-F5, GTM-F1, RED-F1, RED-F6 | 7 | Must | L0 | 12 |
| F03 | Run validity | Machine-wide `bench.lock`, pre-flight (AC power, thermal state, free RAM, swap, background load), `INVALID` status with reason, A/A calibration and a canary engine | QA-F1, QA (CP1 canary), REL-F6 | 3 | Must | L0 | 8 |
| F04 | Cache states and enforced cap | `cold` (evict + verify ≈ 0% residency), `warm`, `uncached`, `reference`. `bench --enforced` wires a ballast so that only N GB stay free; fallback "unenforced, N GB free". | QA-F8, GTM-F3, QA §5.3 | 3 | Must | L0 | 8 |
| F05 | Parity column | Temperature-0 comparison against the engine's own fully resident reference: agreement length, top-1 agreement, KL / PPL delta where logprobs exist, and the A/A bound. Bit-exact mode within the same path and batch size. | QA-1, MLR-F5, GTM-F4, RED-F3, INF-F4, PRD-F7, QA-F7 | 7 | Must | L0 | 10 |
| F06 | Engine recipes | Declarative JSON recipe per engine: version probe, argv template, health URL, endpoint and licence. Validated by a schema. First set: brew llama.cpp, llama.cpp master, the #33248 branch, BigMoeOnEdge, colibrì dev Metal. | GTM-F2, RED-F4, I-2 | 2 | Must | L0 | 8 |
| F07 | Bench record and schema | Versioned JSON record: environment fingerprint (chip, RAM, OS, power, engine version, model sha256), raw samples, labels and the exact command. Hashed. | REL-F8, GTM-F1, QA-F6, QA-F10 | 4 | Must | L0 | 5 |
| F08 | Host probe and `doctor` | Chip, RAM, swap, free disk, Metal device, wire limit, installed engines and versions, bind address and auth state, data locations | REL-F7, SEC-F9 | 2 | Should | L1 | 5 |
| F09 | Results repository and checker | Rows committed as files. CI validates the schema, the hash, the version pins and the labels. Outside submissions arrive by pull request and are marked `community` until reproduced. | QA-F10, GTM-F7 | 2 | Should | L1 | 6 |
| F10 | Results page | Static site generated from rows: filter by Mac class, model and cap; a permalink, raw JSON and command per row; label badges; relative headline view | GTM-F5, RED-F5, PRD-F5 | 3 | Must | L1 | 10 |
| F11 | Method and dispute document | Definitions (CP6, cache states, parity modes), vendor-recommended flags, the ranking rule, and the correction process through recipe pull requests | GTM-F8, QA §5 | 2 | Must | L1 | 4 |
| F12 | GGUF metadata reader | Reads the header and tensor index safely (bounds-checked, size limits; SEC-F7 applied to our parser). Derives architecture, experts and layers, and the size of weights / KV / compute per context. | ARC-F1, INF-F1, SEC-F7 | 3 | Must | L1 | 6 |
| F13 | `plan --mem N` | The deterministic ranking rule over committed rows, with three outcomes: measured, interpolated, or no data plus the `bench` command. It may recommend any engine, including a resident model in another runtime. Prints the exact command, or refuses with a reason. | ARC-F1, GTM-F6, RED-F7, PRD-F8, PRD-F2, INF-F1, MLR-F2 | 7 | Must | L1 | 10 |
| F14 | Verified model pull and catalogue | Curated catalogue (repo, pinned revision, sha256, base-model licence, Apache/MIT only by default). Resumable download, safe paths, atomic rename. `--allow-unverified` for anything else. | SEC-F2, SEC-F3, MLR-F3 | 2 | Must | L1 | 8 |
| F15 | Model store and import | `models ls / rm / gc`, `import --from ollama\|lmstudio\|hf` by link, never a copy. A free-space guard keeps ≥ 10 GiB free. | REL-F4, I-4 | 1 | Should | L1 | 6 |
| F16 | Privacy baseline | No telemetry, `--offline`, every network call documented. No prompts in logs; routing traces never leave the machine. | SEC-F4, SEC-F10, SEC-9 | 1 | Must | L1 | 3 |
| F17 | Homebrew tap and release | Pure-JS formula (esbuild bundle, `depends_on "node"` / `"llama.cpp"`). Tag → build → sha256 + provenance attestation → GitHub release → tap bump. | ARC-F6, REL-F1, REL-F3, GTM-F9, PRD-F6 | 5 | Must | L1 | 8 |
| F18 | Engine contract and FakeEngine | `LaunchSpec`, `Capabilities`, events and exit classes. Capability / version-range probe of `llama-server` with refusal outside the range. A FakeEngine so the TS side is tested on every merge without Metal. | QA-F3, ARC-F7, ARC (joint), QA-F2 | 3 | Must | L2* | 10 |
| F19 | `run` / `serve` with secure gateway and supervisor | Starts stock `llama-server` from a plan, on a UNIX socket in a 0700 directory with a scrubbed env. Our loopback listener checks the token and the Host / Origin allow-lists and proxies streaming. Prompt cache on, slot save / restore across restarts. Pressure-shrink: re-plan and restart. Plan-vs-actual report. | ARC-F2, ARC-F3, ARC-F5, PRD-F3, PRD-F9, SEC-F1, INF-F3 | 4 | Must | L2 | 18 |
| F20 | `connect <agent>` | Two tested coding-agent recipes. Fixed list of config files, dry-run diff, consent, backup, atomic write, token in Keychain or a 0600 file, `connect --undo`. A tool-call smoke test against the running model. | PRD-F4, GTM-F10, RED-F9, SEC (joint) | 3 | Should | L2 | 10 |

\* F18 is in Wave 1 because its contract is frozen in Wave 0 and FakeEngine tests the
`bench` runner too. Its supervisor-facing parts are used only in L2.

**Totals:**

| Layer | Features | Est h |
|---|---|---|
| L0 (Phase 0 tooling) | F01–F07 | 61 |
| L1 (public launch) | F08–F17 | 66 |
| L2 (after K2) | F18–F20 | 38 |
| **All** | **20** | **165** |

Phase 0 experiments, below, are extra.

## 3. Phase 0 experiments (not features)

These are measurements the gates need, not product code. Each one runs serially under
`bench.lock`.

| ID | Experiment | Uses | Machine h | Owner action |
|---|---|---|---|---|
| X1 | Measurement calibration: the I-1 candidates against Activity Monitor, `vmtouch -e`, ballast wiring, A/A spread | F01, F03, F04 | 3 | Close heavy apps; one `sudo purge` if eviction fails |
| X2 | K1 engine gate on the five recipes, Qwen3.6-35B-A3B UD-Q4_K_M, 12 GB of load, ≤ 8 GiB, 8K / 32K, cold 12k prefill | F01–F07 | 12–16 | Start overnight batches; repeat on another day |
| X3 | Parity A/A and cross-path on the same file | F05 | 4 | — |
| X4 | K2 quality: arms A / B / C, about 100 paired TS / Node tasks, a tool-call slice, McNemar. Two disk passes. | F02, eval harness | 30–40 | Approve downloads (D4) |
| X5 | Routing-trace capture and offline replay (CP2 criterion 2), only if K1 fails | engine debug output | 4 | — |
| X6 | Upstream report: #33248 / #23440 numbers on M5, drafted for the owner | F07 rows | 1 | Owner posts in their own words |

## 4. What was left out, and why

| Candidates | Reason |
|---|---|
| MLR-F1, PRD-F1, RED-F10 (own pager); INF-F8, INF-F9 (Metal miss path, layer prefill) | CP2: no own C++. Metal and prefill work goes upstream (#23440, #25294). |
| MLR-F6 (lookahead prefetch), MLR-F7..F9, INF-F6, ARC-F9, SEC-F8 (profiles, adaptation, export) | CP4: no placement code. Static hot sets do not transfer, and profiles leak language and topic. |
| REL-F2, SEC-F6 (patch queue, daily rebase) | No fork to rebase. Replaced by the version-range probe and the nightly compat job. |
| SEC-F5, REL-F9 (notarised binary) | CP5: nothing of ours to sign. Could, only for a direct download. |
| REL-F5 (CPU pager CI on a tiny MoE) | No pager. The tiny-GGUF idea survives in the nightly contract test for F18. |
| QA-F4 (pager trace + replay) | Phase 0 experiment X5 only |
| QA-F9 (slot checksum self-check) | No pager |
| ARC-F8 (`--moe-cache-host-mib`) | Not a feature: it is a recipe field once #33248 merges (F06) |
| INF-F5 (pinned packaged engine) | Fallback only: a keg-only pinned formula if weekly bumps break plans (CP5) |
| INF-F7 (`F_NOCACHE` upstream PR) | Owner's upstream track (CP3), not a product feature |
| MLR-F10, PRD-F10 (80B, second model with a profile) | After launch; a second model is a catalogue row, not a feature |
| RED-F8 (Edge0, Strata recipes) | Could: own formats and large downloads. Add as recipes after launch. |
| REL-F10 (Linux CUDA / Vulkan) | Untestable on the owner's hardware |
