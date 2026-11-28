# 07 — Senior Release / Platform Engineer (REL)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Checks were run on 2026-11-28 with read-only `gh api` queries, web pages and local read-only
commands. Third-party clones in the session scratchpad were read and never built.

## 1. Verdict

**CONDITIONAL GO, 4/10 for the proposal as written, about 7/10 if it is restructured.** The
release side is buildable by one person only if the product **does not keep a private fork of
llama.cpp**. Since October upstream has had its own MoE expert cache (`llama_moe_cache`), the
single most active subsystem in the repo, and a disk tier for it was opened as a PR on
2026-11-28 (REL-1). Conditions: (a) engine work is upstream-first, and any local delta is a small
patch queue on a pinned upstream semver tag; (b) distribution is an own Homebrew tap with
arm64 bottles that install two executables, not "one binary" in homebrew-core (REL-4, REL-6);
(c) a disk and benchmark plan that matches the machine as it is today: 55 GiB free and 16 GB
of swap in use, not the 84 GB in the baseline (REL-2).

## 2. What is strong

- **Building on llama.cpp instead of a new engine is right for release work.** Upstream already
  publishes builds for every platform on every build tag: `b12833` has 38 assets, including
  `llama-b12833-bin-macos-arm64.tar.gz` (16.9 MB), CUDA 12.8/13.5, Vulkan and ROCm builds for
  Linux and Windows, and an xcframework (`gh api repos/ggml-org/llama.cpp/releases/tags/b12833`).
  If we stay on unmodified upstream, Linux and Windows engines come almost for free.
- **Upstream now has stable semver tags.** v0.4.0 (2026-09-04) → v0.5.0 → v0.6.0 → v0.7.0 →
  v0.8.0 → v0.9.0 → v1.0.0 (2026-11-13) → v1.1.0 (2026-11-26): one every 7–19 days, with
  written API-change notes. That gives a pin target far better than the 28-per-day `bNNNN` builds.
- **Metal packaging is solved upstream.** `GGML_METAL_EMBED_LIBRARY` is ON by default when
  Metal is on (`ggml/CMakeLists.txt:243`). It embeds the preprocessed `.metal` *source* into a
  `__DATA,__ggml_metallib` section with `.incbin` (`ggml/src/ggml-metal/CMakeLists.txt:79-146`),
  and Metal compiles it at run time. No `.metallib` file ships and no full Xcode is needed to
  build. Upstream's own macOS release job builds this way (`release.yml`, `macos-26`,
  `-DGGML_METAL_EMBED_LIBRARY=ON`).
- **homebrew-core already ships `llama.cpp` 1.1.0 and `ggml` 1.1.1 with bottles** for
  `arm64_golden_gate` (macOS 27), `arm64_tahoe`, `arm64_sequoia` and Linux, bumped within two
  days of the upstream tag (formulae.brew.sh API; 42,100 installs in 30 days). A control plane
  over unmodified upstream can depend on that formula.
- **GitHub-hosted macOS arm64 runners are free for public repos** and build llama.cpp with a
  warm ccache in 88 s. Upstream job `macos-latest-arm64`, run 46161261088 on 2026-11-28: the
  Build step ran from 15:43:00 to 15:44:28.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| REL-1 | P0 | The planned fork patch sits in upstream's hottest, most contested area. Upstream merged "llama : add a GPU cache for MoE experts kept in host memory" (#29887, 761 lines, 2026-10-07). `src/llama-moe-cache.cpp` has had 10 commits since then: SLRU, LRFU/ClassLRU, CPU fallback, a move out of `llama-graph`, multi-backend selection (#33133, merged 2026-11-27). PR #33248 "add disk-backed host cache" (`GGUF -> host cache -> device cache`, `pread`, `--moe-cache-host-mib`, M3 Pro numbers) opened on 2026-11-28 at the maintainer's request. The original Metal PoC #23440 has been open since 2026-05-20, is `CONFLICTING`, and was rewritten rather than rebased once the upstream cache landed. At least ten other open PRs compete on moe-cache (#33130, #31139, #31095, #30594, #27861 and more). A private fork would collide with each of them. | `gh pr view 23440/33248/29887 -R ggml-org/llama.cpp`; `gh api repos/ggml-org/llama.cpp/commits?path=src/llama-moe-cache.cpp`; `gh search prs "moe cache"` | Decide before any code: no long-lived fork. Contribute the pager upstream, to #33248 or after it, and build flamingo as the control plane, planner, profiles and packaging over **unmodified** upstream. Allow a local patch queue only for changes upstream has not merged yet, and cap it in size (REL-3). | S (decision) | CONFIRMED |
| REL-2 | P0 | The disk is smaller than the baseline says, and the machine is already swapping. `df -h` shows 55 GiB free on the Data volume (94% used), and `diskutil` reports 59.3 GB container free space, not "about 84 GB". `vm.swapusage` shows 17.4 GB total and **16.3 GB used**. Swap lives on the same SSD, so it eats into the disk and competes with expert `pread` I/O. Phase 0 asks for one 20 GB test model, plus colibrì on the same model, plus Edge0, which runs on MLX weights: a second copy of roughly the same size if the MLX checkpoint is 4-bit. With worktrees and build caches that does not fit with safe headroom. | `df -h /System/Volumes/Data`, `diskutil info /`, `sysctl vm.swapusage` (2026-11-28) | Correct the baseline. Keep a hard floor of 15 GB free for swap and the OS. Run Phase 0 comparisons one after another, deleting each model before the next. Free disk before Phase 0, or decide on an external NVMe (which would also be a second, slower benchmark tier). Benchmarks need a quiet-machine protocol: swap usage recorded, other sessions paused. | S | CONFIRMED |
| REL-3 | P1 | Upstream velocity rules out casual rebasing. Commits to `master`: 2,175 in the 13 weeks from 2026-08-28 (about 167 a week) and 868 in the last 30 days (about 200 a week). Build tags run b11849 (10-24) → b12833 (11-28), about 28 a day. Commits per file over 13 weeks: `src/models/` 201, `ggml/src/ggml-metal/` 123 (about 9.5 a week), `src/llama-model.cpp` 100, `src/llama-graph.cpp` 83, `src/llama-context.cpp` 77, `common/arg.cpp` 49, `ggml-metal-ops.cpp` 44, `ggml-metal-device.m` 41, `include/llama.h` 25, `ggml-backend.cpp` 22, `llama-model-loader.cpp` 18, `llama-mmap.cpp` 8. The PoC patch #23440 touches 24 files, nine of them Metal internals, plus `llama-context`, `llama-model`, `llama.h` and `arg.cpp`: every hot file on the list. | `gh api repos/ggml-org/llama.cpp/commits?path=…&since=2026-08-28` (paginated counts); `review-qa/pr23440.diff` file list | Mechanism: pin an upstream **semver tag**, not a `bNNNN` build. Keep local changes as `engine/patches/NNNN-*.patch` (a quilt-style queue), applied by a script and rebased only when a new upstream tag lands (every 1–2 weeks), each time followed by the parity gate. Budget: 1–3 Opus h per rebase if the queue stays inside `llama-moe-cache.*` and `arg.cpp`; 4–12 Opus h plus about 1 h of laptop gate time if it touches `ggml-metal`. Steady state is about 2–6 Opus h a week (PLAUSIBLE). Upstream acceptance is the exit for every patch, and a patch older than two upstream tags is either upstreamed or dropped. | M | CONFIRMED (velocity), PLAUSIBLE (cost) |
| REL-4 | P1 | homebrew-core is closed to the proposal as written. (1) A self-submission needs ≥90 forks, ≥90 watchers or ≥225 stars, and a repo under 30 days old is "normally not eligible" (Package Acceptance Policy). (2) The homebrew-core `llama.cpp` formula says `odie("we do not want to bundle ggml")` and builds with `-DLLAMA_USE_SYSTEM_GGML=ON`, so a formula that vendors a patched ggml will not be accepted. (3) Binary-only artefacts belong in casks, and command-line tools belong in core as source builds. (4) Homebrew 7 requires explicit trust for non-official taps (`brew trust --formula user/repo/foo`). | docs.brew.sh/Package-Acceptance-Policy, /Acceptable-Formulae, /Acceptable-Casks, /How-to-Create-and-Maintain-a-Tap; `Formula/l/llama.cpp.rb`; local `brew --version` = 7.0.15 | MVP: own tap `<owner>/homebrew-flamingo` built with `brew tap-new`, bottles built by its default Actions workflow and published with `brew pr-pull`, install line `brew install <owner>/flamingo/flamingo`. homebrew-core only later, and only if the engine is unmodified upstream (`depends_on "llama.cpp"` or `"ggml"`) and the notability bar is met. | M | CONFIRMED |
| REL-5 | P1 | No Developer ID or notarisation is needed for a Homebrew formula. Notarisation only matters for direct downloads and casks. arm64 needs a code signature, and the ad-hoc signature that the linker applies is enough. Homebrew 5.0 deprecated `--no-quarantine` and planned to disable casks that fail Gatekeeper from September 2026. A cask would therefore force Developer ID plus notarisation ($99 a year Apple Developer Program). Upstream llama.cpp itself ships its macOS tarballs without Developer ID signing: there is no `codesign` or `notary` in any workflow. | brew.sh/2025/11/12/homebrew-5.0.0; developer.apple.com/programs/whats-included ($99); `grep -n codesign .github/workflows/*.yml` returns nothing | Ship a formula, not a cask. Skip notarisation for the MVP. Add it (Could, S plus $99 a year) only if a curl/zip direct download becomes a channel, because browser downloads get quarantined. That Homebrew does not quarantine formula and bottle files is reported by maintainers but not documented, so it rests on PLAUSIBLE sources. | S | CONFIRMED (policy), PLAUSIBLE (formula quarantine detail) |
| REL-6 | P1 | "One binary" is the wrong goal. **Node SEA** (Node 26.13.1 docs) is Stability 1.1 "Active development". `--build-sea` exists since 25.5, but `.node` addons "cannot be loaded directly from the VFS" and must be written to a temp file. **Bun** 1.4.5 `--compile` embeds `.node` addons and assets, but embedded files live in a read-only `/$bunfs`, so an embedded engine executable must be extracted before it can run, and its docs recommend JIT entitlements when codesigning. **Deno** 2.9 `compile` signs ad-hoc by default, and native code needs its self-extracting mode. Every option ends in extract-to-cache-on-first-run, which adds a second, invisible install location that `brew uninstall` does not clean. | nodejs.org/api/single-executable-applications.html; `oven-sh/bun` `docs/compiler/executables.mdx` (via `gh api`, lines 920-935, 982, 1180-1223); docs.deno.com/runtime/reference/cli/compile | Ship **two executables in one formula**: `bin/flamingo` (the control plane: a Bun-compiled binary, or a bundled JS file run by Homebrew `node`) and `libexec/flamingo-engine` (a `llama-server`-style process built from source in the bottle). The control plane finds the engine by a path relative to itself. This keeps engine crashes out of the TypeScript process and lets the engine be swapped for an upstream build. | M | CONFIRMED |
| REL-7 | P1 | CI cannot gate speed or real Metal behaviour. Standard arm64 runners have 3 cores (M1), 7 GB RAM and 14 GB SSD, and nested virtualisation is unsupported. A 20 GB model does not even fit on their disk. Upstream disables `test-llama-archs` and `test-llama-context` on hosted macOS ("Metal Paravirtual devices are difficult to support") and runs real Metal CI on `[self-hosted, macOS, ARM64]`. Pricing: standard runners are free for public repos. Private repos pay $0.062 a minute for standard macOS and $0.102 for M2 Pro xlarge; larger runners are never free. The $0.002/min self-hosted charge announced for March 2026 was postponed (GitHub changelog 2025-12-16, The Register 2025-12-17). | docs.github.com/…/github-hosted-runners; …/actions-runner-pricing; upstream `build-apple.yml` lines 99-108, `ci-self-hosted-metal.yml:53` | Make the repo public from day one so CI is free. Hosted CI runs the TypeScript tests, the engine build, and a **CPU-backend** pager and parity test on a tiny MoE GGUF under a forced small budget. The laptop is the only Metal and speed gate: `flamingo bench` writes a results JSON with hardware, swap and versions, which the owner commits. **Never register the laptop as a self-hosted runner on the public repo**: pull requests from forks would run code on it. | M | CONFIRMED |
| REL-8 | P1 | Parallel worktrees on one 10-core laptop. A Mac (Metal + CPU) build compiles about 525 C/C++/ObjC translation units, roughly 394k lines (count from the shallow upstream clone). A shallow source tree is 237 MB. Estimates: a cold build takes 3–6 min alone on the M5 and 10–20 min while four sessions compile at once; a build directory is 0.5–1.5 GB. Disk is not the binding constraint; CPU contention and benchmark noise are. The machine has no `cmake`, `ninja` or `ccache`, and only Command Line Tools (`xcrun -f metal` fails). That is fine with the embedded library, but shader-debug builds would need full Xcode. | local `which`/`xcrun` checks; `find … | wc -l` on `review-inf/llama-upstream`; upstream run timing above | (1) Keep the engine in its own directory: `engine/UPSTREAM` (the tag), `engine/patches/`, `engine/build.sh`. (2) Build a prebuilt engine artefact keyed by `git rev-parse HEAD:engine` into a shared `_temp/flamingo-cache/engine/<hash>/`, so TypeScript-only items never compile C++; the gate fails if the hash is missing and the diff touches `engine/`. (3) Shared ccache with `CCACHE_BASEDIR` set to the worktree parent folder and a 5 GB cap. (4) A `bench.lock` file: while one session benchmarks, the others must not compile. (5) Install `cmake`, `ninja` and `ccache` before the first item. | M | PLAUSIBLE (times, sizes), CONFIRMED (tool gaps) |
| REL-9 | P1 | Model storage should reuse the Hugging Face cache layout. Upstream `llama.cpp -hf` now resolves `LLAMA_CACHE` → `HF_HUB_CACHE` → `HUGGINGFACE_HUB_CACHE` → `HF_HOME/hub` → `XDG_CACHE_HOME/huggingface/hub` → `~/.cache/huggingface/hub` and parses `models--` folders (`common/hf-cache.cpp:34-62`). Ollama keeps content-addressed `blobs/sha256-*` plus manifests, and LM Studio keeps plain `.gguf` files per publisher/repo (both PLAUSIBLE, not re-read). On this laptop none of `~/.cache/huggingface/hub`, `~/.ollama/models`, `~/.lmstudio/models` or `~/Library/Caches/llama.cpp` exists, so the owner's first 20 GB test model is a fresh download in any case. | `common/hf-cache.cpp`; local `ls` | Store models in the HF hub layout, so llama.cpp, `hf` and flamingo share one copy. `flamingo models import --from ollama\|lmstudio` registers existing files by symlink or APFS clone (`cp -c`) after a GGUF header and sha256 check, never by copy. Before a download: check free space, and refuse if `size + 15 GB` is not available. Resume partial downloads. `flamingo models ls/rm/gc` removes only files flamingo owns. Profiles are stored separately and keyed by model sha256. For development, one shared read-only model directory under `_temp/flamingo-models/` (HF layout, `chmod a-w`), with `HF_HUB_CACHE` pointing to it in every worktree. | M | CONFIRMED (llama.cpp, local state), PLAUSIBLE (Ollama, LM Studio layouts) |
| REL-10 | P1 | Versioning and rollback are undefined. Users will report bugs against "flamingo X", while the behaviour depends on the upstream tag, the patch queue, the model file and the profile version. | reasoning; upstream semver tags above | Use flamingo's own semver (0.x until the API is stable). `flamingo --version` prints `0.4.1 (llama.cpp v1.1.0 + 2 patches, profiles v3)`. Release-please or changesets produce the changelog from conventional commits. Pipeline: tag → bottles → tap PR → `brew pr-pull`, with checksums and an SBOM on the GitHub release. Rollback: ship a fix-forward patch release within hours. `brew pin` and `brew version-install` (Homebrew 7) let users stay on an old version. Profiles and the state directory carry a schema version and are read by N and N-1. | M | PLAUSIBLE |
| REL-11 | P2 | Linux and Windows with 8 GB VRAM cards cannot be verified with the hardware available. Hosted GPU runners exist (Linux 4-core GPU $0.052 a minute, Windows $0.102), but they are larger runners, never free, and their card is not an 8 GB consumer part. Windows has no `pread` or `O_DIRECT`; it needs `ReadFile` with OVERLAPPED and `FILE_FLAG_NO_BUFFERING`, which is a separate I/O path to test. | actions-runner-pricing page; reasoning | Only possible without a fork: then upstream's CUDA and Vulkan release builds are reused and flamingo adds a planner per backend. Label Linux CUDA "experimental, community-verified" with a hardware-report template. Budget rented GPU hours for each release. Windows waits until a contributor with hardware appears. | XL | PLAUSIBLE |
| REL-12 | P2 | Supply chain of a consumed engine. Upstream macOS tarballs are not Developer-ID signed, and we did not check for build attestations. | workflow grep above | When consuming upstream binaries (as on Linux), pin the URL and our own sha256 in the release manifest. On macOS, build the engine from source in the bottle. | S | CONFIRMED (no signing), PLAUSIBLE (attestations) |
| REL-13 | P3 | Homebrew moved Intel macOS to Tier 3 from September 2026 and builds no new Intel bottles. | brew.sh 5.0.0 notes | Make the product arm64-only on macOS and say so. | S | CONFIRMED |

### 3.1 Disk budget (questions 5 and 6)

Starting point: 55 GiB free on 2026-11-28 (CONFIRMED). The sizes below are estimates
(PLAUSIBLE) except the 20 GB model, which the baseline fixes.

| Item | Size | Notes |
|---|---|---|
| Floor for swap, OS updates and caches | 15 GB | 16.3 GB of swap is already in use; do not plan into it |
| Test model, one shared read-only copy in HF layout | 20 GB | Never one copy per worktree |
| Edge0 MLX weights for the Phase 0 comparison | about 20 GB | Only during its measurement, deleted afterwards |
| colibrì converted container, if it does not read the GGUF directly | 0–20 GB | colibrì reads GGUF natively per baseline §2, so likely 0 |
| Four worktrees: source and TypeScript `node_modules` | about 2 GB | about 240 MB of engine source plus about 250 MB of `node_modules` each |
| Engine build directories (only worktrees that touch `engine/`) | 1–3 GB | 0.5–1.5 GB each; prebuilt artefacts are shared |
| Shared ccache | 5 GB | Capped with `ccache -M 5G` |
| **Total at Phase 0 peak** | **63–85 GB** | **Does not fit in 55 GiB.** Without Edge0 it is 43–45 GB, which fits with a margin of about 10 GB |

Consequences: Phase 0 must either free about 20–30 GB first or run the Edge0 measurement on its
own with everything else deleted. During Phase 1 and later, with one model, the setup fits as long
as no session downloads a second model. That is why the free-space guard in REL-9 is a Must, for
the development sessions as much as for users.

### 3.2 Weekly fork maintenance (question 3)

| Scenario | What happens each upstream tag (every 7–19 days) | Opus h per week | Owner time per week |
|---|---|---|---|
| A. No fork: control plane over unmodified upstream | Bump `engine/UPSTREAM`, run CI and the laptop parity check | 0.5–1 | 15 min review, about 30 min laptop gate |
| B. Patch queue inside `llama-moe-cache.*`, `arg.cpp`, `llama.h` | Reapply 2–5 patches, fix conflicts in moved code, parity check | 2–4 | 30 min review, about 1 h laptop gate |
| C. Fork that touches `ggml-metal/*` (like PR #23440) | Conflicts at nearly every tag (about 9.5 Metal commits a week), rework kernels, re-benchmark | 6–12, with spikes when upstream refactors | 1–2 h, plus benchmark reruns |

The figures are PLAUSIBLE: they are derived from the churn counts in REL-3, not measured. The
#23440 history is the evidence for scenario C: the author did not rebase but rewrote the branch
once upstream moved. Scenario C is the "heroics from one maintainer" that the primary question
rules out. Scenario B is sustainable only if a patch either lands upstream or is dropped within
two upstream tags.

### 3.3 Minimum release pipeline for a first public release (question 9)

Needed for the first public release:

1. A `release` workflow on a `v*` tag. It runs on `macos-26` arm64 and builds the engine from the
   pinned upstream tag plus patches, with `GGML_METAL_EMBED_LIBRARY=ON` and deployment target 14.
   It builds the control plane, runs the CPU parity test and a smoke test (`flamingo doctor`,
   then `flamingo run` against a tiny model on CPU), and uploads the tarball with its sha256 and
   an SBOM to an immutable GitHub release.
2. A tap repository with the `brew tap-new` workflows: a formula bump PR with bottles for
   `arm64_golden_gate` and `arm64_tahoe`, published with `brew pr-pull`.
3. A changelog from conventional commits (release-please). The release notes name the upstream
   tag and the list of patches.
4. A laptop benchmark JSON attached to the release by the owner. It is the only
   speed claim; the hosted runner's numbers are never published.
5. A documented rollback: `brew pin`, a fix-forward release, and N-1 readable state.

Can wait: notarised direct downloads, homebrew-core, Linux builds, auto-update inside the
binary (Homebrew handles updates), signed provenance attestations, a Docker image.

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| About 84 GB free of 926 GB (baseline §5) | `df -h`, `diskutil info /` on 2026-11-28 | **Wrong today**: 55 GiB / 59.3 GB free, 94% used, and 16.3 GB swap in use |
| Apple M5, 10 cores (4P+6E), 24 GB | `sysctl` | Confirmed: `Apple M5`, `hw.memsize` 25769803776, 4 + 6 |
| llama.cpp RFC #23324 / PoC "not merged when read"; "whether the RFC moved after May 2026" is unknown | `gh pr view 23440`, `gh search prs` | PR #23440 is still open and `CONFLICTING`, but upstream merged its own `llama_moe_cache` (2026-10-07), and a disk tier PR #33248 opened 2026-11-28. The field moved a lot. |
| "A small patch that could go upstream" | PoC file list; upstream churn | The PoC touches 24 files across upstream's hottest code. Upstream is building the same thing generically, so the patch will not stay small as a private fork. |
| "One binary through Homebrew" | Brew policy, formula sources, SEA/Bun/Deno docs | Only through an own tap. homebrew-core rejects bundled ggml and new self-submitted repos. "One binary" needs extract-on-first-run. |
| llama.cpp licence and size | `gh api repos/ggml-org/llama.cpp` | MIT, 136,479 stars, 26,203 forks, about 510 MB of repo history |
| Metal can be packaged into a single binary | upstream CMake | Yes: the source is embedded via `.incbin` and compiled at run time |
| CI can compare logits and perplexity (baseline §4.4) | runner specs, upstream test exclusions | Only on CPU with tiny models in hosted CI. Metal and speed only on the laptop. |
| Ollama / LM Studio files can be reused | not re-read | PLAUSIBLE; none of these caches exists on this laptop |

## 5. Changes to the proposal

1. §4 "Do not write a new engine. Build on a fork of llama.cpp" → "Build on **unmodified upstream
   llama.cpp pinned to a semver tag**. Pager work is contributed upstream (`llama_moe_cache`
   host/disk tier). A local patch queue is allowed only as a temporary bridge, at most two
   upstream tags old."
2. Component 1 → re-scope as "upstream contribution plus benchmarks". Our differentiator moves to
   components 2–3: the budget planner, learned profiles, the memory-pressure controller and
   packaging. These must work against whatever cache API upstream exposes. (The scope question
   belongs to INF and PRD; this is the release consequence.)
3. Component 3 "One binary through Homebrew" → "One `brew install` from our own tap, installing
   `flamingo` plus `flamingo-engine`, arm64 macOS only. homebrew-core once the notability bar
   is met and no ggml is vendored."
4. Component 4 → "Hosted CI: TypeScript tests, engine build, CPU parity on a tiny MoE. The laptop
   bench is the only Metal and speed gate, run under a documented protocol and committed as
   JSON. No self-hosted runner on the public repo."
5. Phase 0 → add a step 0: free disk to at least 75 GB, or get an external NVMe; install
   `cmake`, `ninja` and `ccache`; set up the shared model directory and ccache. Run the three
   engine comparisons one after another.
6. Phase 3 → "Linux CUDA/Vulkan reuses upstream builds, labelled experimental and
   community-verified. Windows is unscheduled."
7. §5 constraint: change "about 84 GB free" to "55 GiB free and 16 GB swap in use (2026-11-28)".

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| REL-F1 | Homebrew tap with arm64 bottles that install `flamingo` and `flamingo-engine` | One-line install, no Python, no compiler | M | Low | Must |
| REL-F2 | Engine pin plus patch-queue tooling (`engine/UPSTREAM`, `patches/`, apply/rebase script, parity check after each rebase) | Stays current with upstream models and fixes | M | Medium: upstream churn | Must |
| REL-F3 | Release automation: tag → build → checksums, SBOM → GitHub release → tap bump, with a generated changelog | Trustworthy, frequent releases | M | Low | Must |
| REL-F4 | Model store on the HF cache layout with `models ls/rm/gc/import --from ollama\|lmstudio` and a free-space guard | No second 20 GB download, no full-disk surprises | M | Medium: foreign layouts | Must |
| REL-F5 | Hosted CI on a tiny MoE GGUF: CPU parity and pager logic under a forced tiny budget | Every change gated for correctness at zero cost | M | Medium: CPU ≠ Metal | Must |
| REL-F6 | Developer environment: prebuilt engine artefact keyed by engine hash, shared ccache, read-only model directory, `bench.lock` | Parallel sessions without C++ rebuilds or noisy benchmarks | S–M | Low | Must |
| REL-F7 | `flamingo doctor`: chip, RAM, swap, free disk, Metal device, engine and patch versions, model sha | Useful bug reports; supports the benchmark protocol | S | Low | Should |
| REL-F8 | `flamingo bench --report`: laptop benchmark JSON with environment fingerprint, committed by the owner | Public "tok/s at X GB" claims that can be reproduced | M | Medium: one machine | Should |
| REL-F9 | Developer-ID-signed, notarised tarball for direct download | Install without Homebrew | S (+$99/yr) | Low | Could |
| REL-F10 | Linux CUDA/Vulkan build from upstream release binaries, experimental | Reach to 8 GB VRAM users | XL | High: untestable here | Could |

## 7. Questions

For the owner:

1. Is the repository public from the first commit? Free macOS CI depends on it, and a private
   repo pays $0.062 a minute.
2. Can you free disk to at least 75 GB, or attach an external NVMe, before Phase 0? And can the
   laptop be benchmark-quiet (sessions paused, swap near zero) for about an hour a week?
3. Is contributing the pager upstream, with credit landing in llama.cpp, acceptable for a
   project whose assumed goal is reputation?

For other roles:

- **INF:** can the pager live entirely in `llama-moe-cache.*` and host-side I/O, without
  touching `ggml/src/ggml-metal/*`? That decides whether a rebase costs 1–3 h or 4–12 h, and
  whether a fork is maintainable at all.
- **ARC:** engine boundary, `llama-server` subprocess versus in-process `libllama` through an
  addon? I recommend a subprocess for packaging (REL-6). Does the planner's need for
  fine-grained memory-pressure control force in-process?
- **QA:** can the parity gate be split into CPU-on-hosted-CI and Metal-on-laptop without the
  Metal half becoming a rubber stamp?
- **PRD/GTM:** is Linux CUDA needed at launch, or is "arm64 Mac only" a viable first release?
