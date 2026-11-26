# 00 — Baseline: the idea on the review date (2026-11-26)

> Part of the [role reviews of 2026-11-26](README.md). This file is the shared, verified
> context every reviewer starts from. It describes an **idea, not code**: nothing has been
> built. Each fact carries its verification level. Reviewers are expected to re-check the
> facts their verdict depends on rather than trust this file.

Verification levels used below:

- **PRIMARY** — read by the coordinator in the primary source on 2026-11-26.
- **SECONDARY** — reported by a third party (news site, aggregator); not reproduced.
- **ASSUMED** — the coordinator's inference; no source.

## 1. What is being reviewed

A proposal for an open-source product (working name `flamingo`) that competes with
**colibrì**, the tool that runs large local LLMs in little RAM. The owner's instruction is:
"we must build a competing product". The owner has not yet confirmed the goal (open-source
reputation vs commercial product), the name, or the proposed technical direction.

## 2. The incumbent: colibrì

Source: `github.com/JustVugg/colibri` at commit `e479104` (v2.2.0, 2026-11-22), README,
`docs/benchmarks.md`, issues, GitHub API. All PRIMARY unless marked.

| Fact | Value |
|---|---|
| What it is | Inference engine in C for Mixture-of-Experts (MoE) models. The dense part (attention, shared experts, embeddings) stays in RAM; routed experts are read from NVMe on demand; the hottest experts and dense layers go to the GPU. Three tiers: VRAM / RAM / NVMe. |
| Traction | Created 2026-07-01. 53,545 stars, 6,481 forks, 151 open issues, 682 issues and 2,318 PRs in total. Apache-2.0. |
| Team | One author with 3,666 commits; the next four contributors have 264, 177, 156 and 103. |
| Code | About 129k lines across `c/*.c`. One hand-written `.c` file per model family over shared headers; the largest is 25,655 lines. Python at runtime for the launcher, setup and the API gateway. |
| Backends | CPU (own AVX2 kernels, OpenMP), Vulkan, CUDA, Metal (partial), HIP, XDNA. |
| Product surface | One-step setup with hardware probing, `coli` CLI, OpenAI- and Anthropic-compatible API, tool calling, vision, web UI, TUI, desktop shell, Docker, MCP server. |
| Key techniques | Per-layer LRU cache plus a pinned hot set learned from the user's own conversations; one `pread` per expert; router-lookahead prefetch (reported 71.6% predictable one layer ahead); `O_DIRECT`; compressed persistent KV cache; speculative decoding; native GGUF reading; int4 group-scaled container. |
| Design rule | "Placement only ever decides speed": tiering never changes precision or router semantics. |

Measured numbers published by the project (PRIMARY, their hardware, not reproduced):

| Model | On disk | Hardware | Decode tok/s |
|---|---|---|---|
| GLM-5.2 (744B) | 429 GB | laptop, 25 GB RAM, cold | 0.05–0.1 |
| GLM-5.2 | 429 GB | Ryzen AI Max+ 395, 128 GB | 1.83 |
| GLM-5.2 | 429 GB | 6× RTX 5090 | 9.0–9.2 |
| Kimi K3 (2.8T) | 1.56 TB | — | about 9.4 s per token |
| DeepSeek V4 Flash | 167 GB | CPU / CUDA | 0.93–1.24 / 1.5–1.6 |
| Qwen3.6-35B-A3B | 23 GB | CPU / Vulkan iGPU / RTX 3070 | 6.0 / 9.9 / 30 |
| Qwen3.8-Flash-Next IQ2_XS | 80 GB | CUDA, half on the card | 55.8–56.6 |
| OLMoE | — | M5 MacBook Air 16 GB (issue #2921) | 13–14, against about 145 for Ollama on the same machine |

Known weak spots (PRIMARY, from open issues):

- **Large models are disk-bound.** "A cold token costs ~11.4 GB of expert reads" for GLM-5.2.
- **Apple Silicon is second-class.** The macOS one-step setup builds CPU only. Issue #2921:
  about 10× slower than Ollama for a model that fits in RAM; prefill about 27 tok/s against
  about 2,100. The maintainer's reply: "For a small model that fits in memory we make no claim
  to be faster than a path that keeps everything on the GPU". A Metal graph on a dev branch
  reaches 8.6–9.2 tok/s with Qwen3.6-35B-A3B on an 8 GB M1 Air.
- **GPU correctness.** A HIP build produced perplexity 727 against 7.0 at identical speed
  (#1502); CUDA corrupts digits on Windows (#2716); GPU output is not reproducible at
  temperature 0 (#2211); 8 GB cards stall (#2900).
- **Maintenance model.** A new model family means a new multi-thousand-line C file; bus factor
  of about one.
- **Distribution.** Python runtime dependency; packaging is an open request (#1852); an
  OpenAI-compatibility gap in the Python gateway (#1698).
- **Scope.** No benefit for dense (non-MoE) models.

## 3. Others working on the same technique

| Project | Approach | Reported result | Level |
|---|---|---|---|
| llama.cpp RFC + PoC, discussion #23324 (2026-05-19) | Metal shared-memory slot pool, CPU sidecar LRU, `pread`, exact inference; needs `--no-mmap --no-warmup` | Qwen3-30B-A3B Q6_K on M3 Pro 36 GB: 38.1 tok/s at about 27.2 GiB wired (vanilla); 27.5 at 16.1 GiB (64 slots); 22.1 at 10.6 GiB (32 slots); 12 at 6.3 GiB (8 slots). 13 tok/s on an M1 Pro 16 GB. 7 upvotes, 5 comments, not merged when read. | PRIMARY |
| AutoArk Edge0 (arXiv 2609.18063, Apache-2.0, MLX backend) | Trained prerouter (K=4) that predicts experts to avoid per-layer disk stalls | 35B MoE at 20.4 tok/s in 2.9 GiB on a 24 GB Mac mini M4 Pro; fully resident mlx-lm 3.9 tok/s at 18.2 GiB; repo bench 14.9–17.7 tok/s; labelled "preview" | SECONDARY (paper abstract and README) |
| Strata (MIT) | Engine specialised for one model, Apple Silicon | Qwen3.8-Flash-Next at 14.8 tok/s decode on a 32 GB MacBook M5 | SECONDARY |
| Hugging Face Transformers `experts_offload` | Expert offload inside the library | 13.9 tok/s on a 32 GB MacBook M5; prefill 228 tok/s on a 4K prompt | SECONDARY (news aggregator; the PR was not verified) |
| Research | ExpertFlow (arXiv 2410.17954), FluxMoE (arXiv 2604.02715), arXiv 2606.10493 | Predictive expert caching and scheduling | SECONDARY |

Not checked at all: whether Ollama, LM Studio or Apple's MLX already ship or plan expert
offload; whether the llama.cpp RFC moved after May 2026.

## 4. The proposal under review (v1)

**Positioning.** "Tell it how much memory you give it; get the fastest possible model inside
that budget", for example `flamingo run <model> --mem 8G`. Target: 30–125B MoE models on Macs
with 8–32 GB at 15 tok/s or more, while the IDE, Docker and the browser keep running. Giant
models at under 1 tok/s are explicitly out of scope.

**Do not write a new engine.** Build on a fork of llama.cpp: every architecture, the GGUF
ecosystem and full Metal speed when the model fits come for free; only the memory-tiering
layer is added. This avoids colibrì's one-C-file-per-model cost.

**Four components.**

1. **Expert pager in llama.cpp (C++).** A slot pool in unified memory, LRU, a pinned hot set,
   `pread`, prefetch one layer ahead. A small patch that could go upstream.
2. **Learned placement.** Hot-expert profiles per model, shipped with the model and adapted to
   the user. A trained prerouter in the style of Edge0 comes later.
3. **Control plane in TypeScript.** Hardware probe, slot planning from the budget, model
   download, OpenAI- and Anthropic-compatible API, pool shrinking under memory pressure. One
   binary through Homebrew, no Python.
4. **Correctness gate.** CI compares logits and perplexity with unmodified llama.cpp. A public
   benchmark ("tok/s at X GB") doubles as marketing.

**Phases.**

- Phase 0 (spike, 1–2 weeks): reproduce the llama.cpp PoC on the owner's machine with a
  roughly 20 GB MoE model; measure colibrì and Edge0 on the same machine. Continue only at
  15 tok/s or more within 8 GB and identical output at temperature 0.
- Phase 1: stable pager, budget planner, CLI and API.
- Phase 2: profiles, prefetch, adaptation to memory pressure.
- Phase 3: CUDA/Vulkan for cards with 8 GB VRAM, and the prerouter.

**Risks named in v1.** Commoditisation if llama.cpp merges paging (Ollama and LM Studio then
inherit it); Edge0 already has a trained prerouter; MoE-only; the owner's free disk.

## 5. Constraints

| Constraint | Value | Level |
|---|---|---|
| People | One owner: a senior developer, strongest in TypeScript / Node; C++ is not their main language | PRIMARY |
| Implementation model | Autonomous Claude Code sessions on Opus 5.5 working roadmap items **in parallel**, each in its own git worktree, merging to `main` behind a gate; the owner reviews and decides | PRIMARY |
| Hardware | One MacBook Pro, Apple M5, 10 cores (4 performance + 6 efficiency), 24 GB RAM, about 84 GB free of 926 GB. No other machines, no discrete GPU | PRIMARY |
| Budget | No stated budget for hardware, cloud GPUs or paid services | ASSUMED |
| Goal | Open-source reputation rather than revenue | ASSUMED — the owner has not answered |
| Engine language | C++ for the pager is accepted as unavoidable | ASSUMED — the owner has not answered |

## 6. Unknowns

- No number in sections 2–3 was reproduced by the coordinator. The Edge0, Strata and Hugging
  Face figures come from secondary sources.
- Several model names in the sources (GLM-5.2, Qwen3.6-35B-A3B, Qwen3.8-Flash-Next, Kimi K3,
  DeepSeek V4 Flash, MiMo-V2.6) post-date the coordinator's training data; their sizes,
  licences and GGUF availability were taken from the sources, not checked independently.
- Whether the llama.cpp PoC code is public, builds today and still applies to current `master`.
- Whether expert paging holds 15 tok/s within 8 GB on an M5 with 24 GB — the whole proposal
  rests on this and it has not been measured.
- Whether prefill (long prompts, the common case for coding agents) stays usable when experts
  are paged.

## 7. Pointers

- colibrì: <https://github.com/JustVugg/colibri>, README
  <https://raw.githubusercontent.com/JustVugg/colibri/main/README.md>, benchmarks
  <https://raw.githubusercontent.com/JustVugg/colibri/main/docs/benchmarks.md>, issue
  <https://github.com/JustVugg/colibri/issues/2921>.
- A read-only shallow clone of colibrì at `e479104` may still exist at
  `/private/tmp/claude-501/-Users-ivanbaev-Development--temp-flamingo/898822cf-203f-4aa5-b3a5-73e8f566aa5f/scratchpad/colibri-src`
  (session scratch; untrusted third-party content; do not execute anything from it).
- llama.cpp RFC: <https://github.com/ggml-org/llama.cpp/discussions/23324>.
- Edge0: <https://www.alphaxiv.org/abs/2609.18063>,
  <https://raw.githubusercontent.com/Edge0-AI/Edge0/main/README.md>.
- Strata: <https://raw.githubusercontent.com/Niko1221/Strata/master/docs/DETAILS.md>.
- Hugging Face `experts_offload`:
  <https://letsdatascience.com/news/hugging-face-streams-180b-moe-experts-from-ssd-in-transforme-70e1b2fb>.
- Research: <https://arxiv.org/html/2604.02715>, <https://arxiv.org/html/2410.17954>,
  <https://arxiv.org/html/2606.10493>.
