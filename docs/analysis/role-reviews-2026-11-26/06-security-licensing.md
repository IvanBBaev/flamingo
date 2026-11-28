# 06 — Senior Security & Licensing Engineer (SEC)

> Part of the [role reviews of 2026-11-26](README.md). Contract: [01-roles.md](01-roles.md) §4.

Scope: what can hurt users or the project — the local API, third-party model files, the
download path, user-adapted profiles, licences, the name, release integrity. Method: source
read through the GitHub API (no clone was built or run), published advisories, registry
lookups, vendor write-ups. Evidence keys used below: **LC** = `ggml-org/llama.cpp` at master
`b671865c7b` (2026-11-26), paths relative to the repo root; **CO** = the colibrì clone at
`e479104`; a `GHSA-…` id resolves at `https://github.com/<repo>/security/advisories/<id>`.
Items marked SECONDARY were read in a third-party summary only. I am not a lawyer; items that
need one say so.

## 1. Verdict

**CONDITIONAL GO — 6/10**, through the security and licensing lens only. Nothing here
invalidates the idea: every code base involved is MIT or Apache-2.0, most candidate models are
Apache-2.0 or MIT, and a safe local model server is a solved design that the incumbent already
ships. The proposal is silent on all of it, and the default it would inherit is unsafe:
`llama-server` has no API key and answers any browser origin with credentials allowed. The
conditions are a licence and reuse policy fixed before any session writes code (SEC-1), a
control plane that owns the only listener with secure defaults (SEC-2, SEC-3), a pinned
upstream with a rebase SLA (SEC-4), verified downloads with a licence-aware catalogue (SEC-8,
SEC-10), user profiles treated as private local data (SEC-9) and a new name (SEC-11). The
score is held down by the permanent security debt of a fork carried by one maintainer, and by
upstream having merged its own MoE cache in October, which makes "a small patch" the least
certain claim in the proposal; if the rebase SLA cannot be staffed, contribute upstream
instead of shipping a binary.

## 2. What is strong

- **A permissive stack.** llama.cpp is MIT (`LICENSE`: "Copyright (c) 2023-2026 The ggml
  authors"), the PoC fork is MIT, Strata is MIT, colibrì and the Edge0 code are Apache-2.0.
  None of them blocks an open-source product or a later commercial one.
- **Most candidate models are clean.** Hugging Face API, 2026-11-26: Apache-2.0 for
  `Qwen/Qwen3-30B-A3B`, `Qwen/Qwen3.6-35B-A3B`, `openai/gpt-oss-120b`, `allenai/OLMoE-1B-7B-*`;
  MIT for `zai-org/GLM-5.2`, `zai-org/GLM-4.5-Air`, `deepseek-ai/DeepSeek-V4-Flash-0731`,
  `XiaomiMiMo/MiMo-V2.6-Flash-RL`. The two exceptions are in SEC-10.
- **"Do not write a new engine" is also the right security decision.** colibrì's hand-written
  loaders drew eight advisories on one day (2026-08-05), five of them memory corruption from
  untrusted model or config files. llama.cpp's loader has the same class of bug (13 published
  advisories) but far more reviewers, an automated code scan, and fixes we get by rebasing.
- **A memory-safe language at the network edge.** If the TypeScript control plane owns the
  socket, then HTTP parsing, authentication, downloads and file-system writes never run in
  C++. That is a better split than exposing `llama-server` directly.
- **Upstream hardened recently, and we inherit it for free** if the pin is recent: Host-header
  check against DNS rebinding (PR #32098, 2026-11-11), SSRF fixes (#32115), sub-path validation
  in the hub cache (LC `common/hf-cache.cpp:173-182`), manual redirect following with a hop
  limit (LC `common/download.cpp:482-525`), RPC off by default (LC `ggml/CMakeLists.txt:251`).
- **A reference for the safe default exists in the incumbent.** colibrì's gateway binds to
  loopback, refuses to listen wider without a key, compares the key in constant time and
  checks the Host header (CO `c/openai_server.py:11226, 11108-11115, 8972-8975, 8982-9000`).
  The behaviour can be specified from that without copying code.
- **"No Python" removes a package manager from install time**, and the owner's standing rule
  (no secrets in git, a gate before merge) matches what SEC-13 asks for.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation | Effort | Verdict |
|---|---|---|---|---|---|---|
| SEC-1 | P0 | **No licence or reuse policy, and the implementation model makes contamination likely.** Parallel autonomous sessions work with competitor source on disk. Apache-2.0 code (colibrì, Edge0) pasted into the engine patch cannot be relicensed to MIT, so it would block upstreaming, and provenance cannot be reconstructed after the fact. P0 by timing, not by gravity: it costs hours now and cannot be retrofitted. | Baseline §4 names no licence; §7 hands every session a colibrì clone. CO `NOTICE`, `THIRD_PARTY_NOTICES.md`. Edge0 `NOTICE` (bundles ggml at `7ab4ee7`, adapts `src/llama-vocab.cpp`, imports a fork of Strata). LC `LICENSE`. | Before the first product session: engine patch under MIT; everything else Apache-2.0; `THIRD_PARTY_NOTICES.md` from the first commit. Code may be copied only from MIT sources (llama.cpp, the PoC fork, Strata) with the notice kept and the origin commit recorded. colibrì and Edge0 are behaviour references: sessions that write engine code do not get their source in context. Put the rule into the project's agent instructions and add a licence check to the gate. Ask the PoC author for an explicit OK and credit them. | S | CONFIRMED (facts), PLAUSIBLE (risk) |
| SEC-2 | P1 | **The server the fork inherits is reachable from any web page by default.** No API key; CORS origins `*` with credentials makes it echo the caller's `Origin`; the DNS-rebinding guard runs only when `--cors-origins` is not `*`. A page the user visits can run inference and read the answers. The same pattern was scored as a CVE in Jan. The same binary also carries RPC, built-in agent tools (`exec_shell_command`, `write_file`), an MCP/CORS proxy and a router mode that upstream excludes from its vulnerability scope. | LC `common/common.h:674-691,710`; `tools/server/server-http.cpp:134-137,347-350,440-442`; `tools/server/README.md:406` ("By default the server reflects any `Origin` header back with credentials allowed"), `:207`, `:231`. Jan CVE-2026-66005 <https://www.vulncheck.com/advisories/jan-local-api-server-cors-origin-reflection-via-binding>. Ollama CVE-2024-28224 <https://nvd.nist.gov/vuln/detail/CVE-2024-28224>. RPC: GHSA-j8rj-fmpv-wcxw (critical, unauthenticated RCE). LC `SECURITY.md`. | Never expose `llama-server`. The control plane is the only listener; the engine child listens on a UNIX socket in a 0700 directory (`--host …sock`, LC README:194) with a per-launch key, slots endpoint off, CORS set explicitly, built without RPC, and never started with tools, agent, MCP or router flags. No "extra engine arguments" pass-through in the MVP. | M | CONFIRMED |
| SEC-3 | P1 | **The product's own API listener has no specified default.** It is new attack surface in new code, and "OpenAI- and Anthropic-compatible" invites browser front ends that push towards open CORS. | Baseline §4.3. Precedents: colibrì GHSA-25w8-8c74-g9c8 (slowloris before auth), GHSA-rfqv-4g4x-j4vr (side endpoint outside auth); llama.cpp CVE-2026-21869 / GHSA-8947-pfff-2f3c (negative integer from client JSON → out-of-bounds write); colibrì GHSA-2h73-p2rc-4796 (same class). | Write the listener contract before code: loopback only; random per-install token (0600) required on every route, compared in constant time; Host allow-list; requests with an `Origin` outside an explicit allow-list (default empty) rejected and no CORS headers sent; `Content-Type: application/json` required on POST; size, time and concurrency limits before auth; numeric fields range-checked in TypeScript before they reach C++; refusal to bind beyond loopback without the token; no TLS in the MVP, so LAN use is documented as unsupported. | M | CONFIRMED (precedents) |
| SEC-4 | P1 | **A fork is a permanent security debt on one maintainer.** Upstream ships several builds a day, has disabled private disclosure and asks for fixes as public pull requests, and treats denial of service as out of scope. Fixes are therefore public from the moment they exist, often without an advisory. Every day the fork lags, its users run publicly documented bugs. | LC `SECURITY.md` ("The private security disclosure program is disabled until further notice. Please submit patches with fixes directly to the repo as public PRs"). 13 advisories via `gh api repos/ggml-org/llama.cpp/security-advisories`, e.g. GHSA-3p4r-fq3f-q74v (bypass of an earlier GGUF fix), GHSA-96jg-mvhq-q7q7. Silent fixes in the last two weeks: #32098, #32115, #32113, #32221, #32551, #33044. Cyera: ten more CVEs, five unpatched at publication (SECONDARY) <https://www.cyera.com/research/breaking-local-ai-runtimes-10-vulnerabilities-in-the-engine-behind-your-open-source-models>. | Ship a patch series on a pinned upstream commit, not a diverging fork. A daily job rebases onto master and runs the gate; target at most 7 days behind master and 72 hours for any fix that touches the GGUF parser, vocabulary, server or `common/jinja/`. A watcher flags upstream commits in those paths. `--version` prints the upstream commit. Publish a `SECURITY.md` with GitHub private vulnerability reporting enabled. If this cannot be staffed, do not ship a binary. | L, then recurring | CONFIRMED |
| SEC-5 | P1 | **"A small patch that could go upstream" is weaker than stated**, and patch size sets the cost of SEC-4. The PoC is an open, unmerged pull request in a personal fork; its diff against its own stale base spans 3,351 files, so its real size is unknown. No llama.cpp member has commented on the RFC. Meanwhile upstream merged a different MoE cache (a GPU cache for experts kept in host memory, `--moe-cache-mib`) and has about 30 follow-up pull requests in the same code, one of them open with "profile prefilling". | `gh api repos/kisasexypantera94/llama.cpp/pulls/2` → open, +758,296/−207,457, 3,351 files, updated 2026-11-14. Discussion #23324: 7 upvotes, 5 comments, last update 2026-09-21. <https://github.com/ggml-org/llama.cpp/pull/29887> merged 2026-10-07, +761/−18, 14 files. LC `common/arg.cpp:2752-2771`. PR #30594 open. | Phase 0 first extracts the PoC as a clean patch on current master and reports its size and its overlap with upstream's MoE cache. Prefer extending upstream's module (MIT, reviewable upstream) over a parallel pager. Decide fork versus upstream contribution on that evidence. For INF and RED to judge the technical overlap. | M | CONFIRMED |
| SEC-6 | P1 | **The pager adds attack surface exactly where the incumbent got a high-severity advisory**: router output → expert index → slot index and file offset. With `pread`, tensor offsets and sizes from an untrusted GGUF become read offsets and lengths into a fixed slot pool. | colibrì GHSA-5xpg-vw35-2687 ("NaN router logits leave MoE top-k selection at best=-1, causing negative-index heap OOB read/write and negative-offset pread"). llama.cpp GHSA-3p4r-fq3f-q74v and GHSA-96jg-mvhq-q7q7 (integer overflow in tensor size → heap overflow). | Validate once at load: every expert tensor's `offset + size` computed with overflow checks, inside the file, equal to the slot size. Non-finite router logits handled exactly as upstream handles them, never used as an index. Bounds checks stay on in release builds; a short read is a hard error. Add a fuzz target for the load-time planner, a malformed-GGUF corpus and an ASan/UBSan job to the correctness gate. | M | CONFIRMED (precedent), PLAUSIBLE (our code) |
| SEC-7 | P1 | **Model files are untrusted input to about 268 KB of template interpreter plus the tokenizer loader.** Jinja chat templates from GGUF metadata run by default. The engine is in-tree C++, so the Python-eval RCE of llama-cpp-python does not apply, but hangs and crashes are outside upstream's scope and vocabulary loading has had heap overflows. Upstream's own advice is to sandbox untrusted models. | LC `tools/server/README.md:240,247`; `common/jinja/` file sizes via `gh api`. CVE-2024-34359 <https://research.jfrog.com/model-threats/gguf-ssti/>. GHSA-8wwf-w4qm-gpqr, GHSA-7rxv-5jhh-j6xx. LC `SECURITY.md`: "Always execute untrusted models within a secure, isolated environment such as a sandbox". | Two tiers. Catalogue models (repository, revision and SHA-256 pinned by the project) run by default; anything else needs an explicit `--allow-unverified` and prints the warning. Engine and control plane are separate processes, so a parser exploit does not hold the API token or the hub token; the engine child gets no credentials in its environment, reads the model directory and writes only its cache. Ask REL whether a macOS sandbox profile for the child is practical. | M | CONFIRMED, PLAUSIBLE (sandbox) |
| SEC-8 | P1 | **The download path is where two comparable tools had their worst bugs, and the proposal puts it in new code.** Upstream's own hub downloader validates sub-paths and resumes by ETag, but I found no content-hash check for hub files: the only SHA-256 handling is a format check on Docker OCI digests. | LM Studio CVE-2026-119979 (backslash file names from a crafted repository → writes outside the models directory → code execution) <https://www.vulncheck.com/advisories/lm-studio-before-0.4.22-1-path-traversal-via-model-downloader>. Ollama CVE-2024-37032 <https://www.wiz.io/blog/probllama-ollama-vulnerability-cve-2024-37032>. LC `common/download.cpp:46-64,371-421,978-993`; `common/hf-cache.cpp:161-182`. | Resolve `repo@revision` to a commit hash; take the file list and LFS SHA-256 at that commit (catalogue entries carry their own pinned hash). Stream the hash while writing `*.partial` (0600) inside a 0700 cache directory; resume by range only if the stored ETag and commit match, then hash the whole file; `fsync` and rename only on a match. Per-segment file-name allow-list; reject `..`, absolute paths, backslashes and writes through symlinks. HTTPS only, at most five redirects, `Authorization` dropped when the host changes, hub and CDN hosts allow-listed. Hub token from the environment or Keychain, never logged. Free-space check first. The engine receives a verified local path, never a URL. | M | CONFIRMED |
| SEC-9 | P1 | **"Profiles … adapted to the user" are derived personal data.** A profile is a per-(layer, expert) activation histogram of the user's own prompts. Routing depends on input, so the histogram encodes the user's mix of languages, domains and tasks. colibrì keeps it in the model directory, where it travels with any copied or shared model. How much it reveals has not been measured. | CO `docs/routing-telemetry.md` (`.coli_usage`, records `<layer> <expert> <count>`; "accumulated over weeks *is* the value of `PIN=auto`"). <https://arxiv.org/abs/2410.22884> shows expert routing can leak a full prompt in a shared batch (a different threat model; cited only for "routing carries prompt information"). colibrì GHSA-rfqv-4g4x-j4vr (telemetry endpoint outside auth). | Two artefacts, two rules. Base profile: built by the project from a public corpus, versioned, hash-pinned, shippable. User profile: in the user data directory, not beside the model; 0600; never uploaded; never in logs or bug-report bundles; removed by `purge`; exported only by an explicit command that warns. No profile exchange in the MVP. No counters exposed without the token. Telemetry: none; the only network calls are downloads the user starts. | S now, M with profiles | CONFIRMED (format), PLAUSIBLE (leak size) |
| SEC-10 | P1 | **Model licences are not uniform and hub tags are unreliable.** Two models the baseline benchmarks against carry custom licences with commercial carve-outs; the most-downloaded GGUF of one is tagged Apache-2.0. A shipped profile computed from a model's activations may count as a derivative work under those licences. Edge0's model artefacts are also under a custom licence. | `https://huggingface.co/api/models/<id>`: `Qwen/Qwen3.8-Flash-Next` → `other`, `qwen-community-1.0` (a "Model as a Service or AI Work Assistant business" needs a separate licence; display rule above 100M MAU or US$20M a month; <https://huggingface.co/Qwen/Qwen3.8-Flash-Next/raw/main/LICENSE>). `moonshotai/Kimi-K3` → `other`, `kimi-k3`. `ISTA-DASLab/Qwen3.8-Flash-Next-GSQ-RCO-GGUF` (7.68M downloads) → `apache-2.0`. Edge0 `licenses/edge0-model/LICENSE` ("Edge0 Community Model License", v1.0, 2026-11-12). | The catalogue records the licence of the base model, not the re-upload's tag, and shows it at download. Default catalogue and shipped base profiles: Apache-2.0 and MIT models only. Custom-licence models install with a notice and no shipped profile until a lawyer answers the derivative-work question. Do not reuse Edge0's trained prerouter weights. Run the headline benchmark on an Apache-2.0 or MIT model. | S | CONFIRMED (licences), PLAUSIBLE (derivative reading) |
| SEC-11 | P1 | **`flamingo` is not usable as the public name.** It is taken on npm and PyPI, it already names a family of ML models, two existing command-line tools install a `flamingo` binary, and third-party trademark listings show FLAMINGO marks in software classes. | npm `flamingo` 4.0.0 and `flamingo-cli` 1.0.5 exist; PyPI `flamingo` 1.12 and `open-flamingo` 2.0.1 exist. GitHub: `mlfoundations/open_flamingo` 4,115 stars, `lucidrains/flamingo-pytorch` 1,264, `NVIDIA/audio-flamingo` 1,225, `snap-stanford/med-flamingo` 457, `flux-subsystem-argo/flamingo` 730 (a CLI), `atredispartners/flamingo` 489 (a credential-capture tool). Homebrew core formula and cask: free (HTTP 404). Trademarks, SECONDARY, aggregator listings only: serial 98790795 (Vyoma GmbH, classes 9/38/42), serial 99383485 (Flamingo AI, Inc., class 42), NVIDIA "MUSIC FLAMINGO" 99644925. | Rename before the first public commit; until then keep the name in one build constant and out of paths, environment variables and package names. Criteria and candidates in §5. Have the final name searched in the USPTO and EUIPO registers directly, ideally by a lawyer. | S | CONFIRMED (registries, GitHub), SECONDARY (trademarks) |
| SEC-12 | P1 | **Release integrity is unspecified** ("One binary through Homebrew"). The binary embeds a C++ engine at some upstream commit and a JavaScript runtime; without provenance in the binary, neither users nor we can tell which upstream fixes a given install has. | Baseline §4.3. Upstream advisories are expressed as build numbers ("patched ≥ b8146"); builds `b12760`, `b12774` and tag `v1.1.0` all date from this week. | `--version` prints product version, upstream commit and patch-series hash. Releases are built only in CI from a tag. Developer ID signing, hardened runtime and notarisation (needs a paid Apple Developer membership: owner decision). `SHA256SUMS` and a build-provenance attestation per asset. Own Homebrew tap first. No update check by default, or one documented HTTPS request. The embedded runtime follows the same patch SLA as the engine. | M | PLAUSIBLE |
| SEC-13 | P1 | **CI, dependencies and repository hygiene need rules from the first commit.** The proposal needs Apple-hardware CI and the owner has one laptop; a self-hosted runner attached to a public repository executes pull-request code on that laptop. The TypeScript side brings the npm supply chain. | Baseline §5 (one machine). GitHub's guidance against self-hosted runners on public repositories (read in secondary sources today, not on docs.github.com). Owner's standing no-secrets rule. | Pull-request workflows run only on GitHub-hosted runners; laptop benchmarks are started by hand, never by a fork's pull request; no `pull_request_target` that checks out PR code; Actions pinned by commit hash; read-only default token. Lockfile committed, `npm ci`, install scripts disabled, few direct dependencies, a minimum age for updates, licence check for the bundle. `.gitignore` covers `.env*` except `.env.example`; secret scanning with push protection on; a secret scan in the gate. | S | PLAUSIBLE |
| SEC-14 | P2 | **Prompt data at rest and the single-user assumption.** Upstream's defaults are sound (slot save path and prompt logging off), but the incumbent's persistent KV cache is a feature the product will be asked to match, state files are parsed input, and a shared instance leaks between clients through cache hit and miss timing. | LC `tools/server/README.md:232,254`; `common/common.h:733`. CVE-2026-43629 and CVE-2026-43630, KV-cache and state restore (Cyera, SECONDARY). Timing argument: reasoned, not measured. | MVP: no prompt text in logs at the default level and no persistent KV cache. Later: opt-in, user cache directory, 0600, loaded only from our own directory, covered by `purge`, save and restore never exposed through the API. State "single-user, loopback tool" in the README; multi-client isolation is out of scope. | S | CONFIRMED (defaults), PLAUSIBLE (timing) |
| SEC-15 | P2 | **The Phase 3 prerouter has an unexamined patent and data position.** A clean-room reimplementation of a published technique gets no patent licence from the Apache-2.0 grant on someone else's code, and training data for a prerouter raises the same privacy question as SEC-9. | Baseline §4.2 ("A trained prerouter in the style of Edge0 comes later"); Apache-2.0 §3 covers contributions as used in the licensed work. No patent search was done. | Before Phase 3: a patent search for the Edge0 and FluxMoE techniques (lawyer); train only on public corpora; publish the training recipe. | S, plus lawyer | PLAUSIBLE |
| SEC-16 | P3 | **Third-party names in marketing.** "OpenAI- and Anthropic-compatible" and benchmarks that name colibrì, Edge0 and Strata are descriptive use; Apache-2.0 §6 grants no trademark rights. | Baseline §4.3, §4.4. | Say "compatible with", use no logos, publish the benchmark method and raw data with every comparison. | S | PLAUSIBLE |

## 4. Facts checked

| Claim | Check | Result |
|---|---|---|
| llama.cpp is MIT | `gh api repos/ggml-org/llama.cpp` and `LICENSE` | Confirmed; 136,339 stars |
| colibrì: Apache-2.0, 53,545 stars, 6,481 forks, 151 open issues (baseline §2) | `gh api repos/JustVugg/colibri` | Confirmed; 53,547 stars at my check |
| colibrì has no known security problems (not stated; baseline lists none) | `gh api repos/JustVugg/colibri/security-advisories` | Eight advisories published 2026-08-05, four high-severity loader bugs, one in MoE top-k selection |
| Edge0 is Apache-2.0 (baseline §3) | `gh api repos/Edge0-AI/Edge0`, `NOTICE`, `licenses/edge0-model/LICENSE` | Code yes. Model artefacts are under a custom "Edge0 Community Model License" since 2026-11-12. Edge0 now also embeds a fork of Strata |
| Strata is MIT (baseline §3) | `gh api repos/Niko1221/Strata` | Confirmed; 48,301 stars, which the baseline does not mention |
| RFC #23324: 7 upvotes, 5 comments, not merged (baseline §3) | `gh api graphql` on the discussion | Confirmed; last update 2026-09-21; no comment by a llama.cpp member |
| "Whether the llama.cpp RFC moved after May 2026" (baseline §3, unchecked) | `gh api repos/ggml-org/llama.cpp/pulls/29887`; LC `common/arg.cpp:2752` | Upstream merged its own MoE cache on 2026-10-07 (`--moe-cache-mib`, GPU cache for host-kept experts). It is not disk paging, but it is the same code area |
| The PoC code is public (baseline §6, unknown) | `gh api repos/kisasexypantera94/llama.cpp/pulls/2` | Public, MIT, open and unmerged, stale base; whether it builds or applies to master was not tested (no builds allowed in this review) |
| "A small patch that could go upstream" (baseline §4.1) | Same PR; the RFC thread | Unverified. The diff shows 3,351 files because of the stale base; a contributor asked for no new model file format |
| Model licences (baseline §6, unchecked) | `https://huggingface.co/api/models/<id>` for 12 models | Ten are Apache-2.0 or MIT; Qwen3.8-Flash-Next and Kimi K3 are custom |
| Hub licence tags can be trusted | Same API on GGUF re-uploads | No: a 7.68M-download GGUF of Qwen3.8-Flash-Next is tagged `apache-2.0` |
| llama-server binds to loopback by default | LC `common/common.h:674`; README:194 | Confirmed (`127.0.0.1`) |
| llama-server is safe from the browser by default | LC `common/common.h:678-691`; `server-http.cpp:134-137,440-442` | No: no key, `Origin` reflected with credentials, Host check skipped when origins are `*` |
| The DNS-rebinding guard is long-standing | `gh api repos/ggml-org/llama.cpp/commits` on `server-http.cpp` | No: added 2026-11-11 (commit `2cbe0ec429`, PR #32098). A pin older than that lacks it |
| llama.cpp accepts private vulnerability reports | LC `SECURITY.md` | No: "disabled until further notice"; denial of service and experimental features are out of scope |
| llama.cpp verifies downloaded model files by hash | Text search in LC `common/download.cpp` and `common/hf-cache.cpp` | Not for hub files (ETag only); SHA-256 appears only as a format check for Docker OCI digests |
| RPC is off unless asked for | LC `ggml/CMakeLists.txt:251` | Confirmed (`GGML_RPC … OFF`) |
| The chat template engine cannot run arbitrary code | LC `common/jinja/` listing | In-tree C++ interpreter, so no Python `eval`; memory-safety and hang bugs remain possible and were not audited |
| colibrì's gateway is safe by default | CO `c/openai_server.py:11108-11115,11226,8972-9000` | Loopback default, refuses wider bind without a key, constant-time compare, Host check |
| `flamingo` is free in package registries | `registry.npmjs.org`, `pypi.org/pypi/<name>/json`, `formulae.brew.sh/api` | npm and PyPI taken; Homebrew core formula and cask free |
| No trademark stands in the way of `flamingo` | One web search; aggregator listings | Not verified. Listings show FLAMINGO marks in classes 9 and 42; none read in an official register |
| MoE routing can leak prompts | <https://arxiv.org/abs/2410.22884> (abstract) | Shown for a shared batch on a two-layer Mixtral; the histogram-inference risk in SEC-9 is my reasoning, not a measurement |
| Cyera's ten llama.cpp CVEs, five unpatched | Vendor article through a fetch summary | SECONDARY; no matching issue found by CVE id in the upstream tracker; current status on master not verified |

## 5. Changes to the proposal

Edits to baseline §4, in its order.

1. **Positioning.** Replace the working name in the example (`flamingo run <model> --mem 8G`)
   with a placeholder until SEC-11 is closed. Add one sentence: "A single-user tool that
   listens on loopback only, requires a local token, sends no telemetry and never uploads
   anything derived from the user's prompts."
2. **"Do not write a new engine."** Replace "Build on a fork of llama.cpp" with "Maintain a
   patch series on a pinned llama.cpp commit: rebased automatically, at most 7 days behind
   master, 72 hours for a security-relevant upstream fix; the pin is printed by `--version`."
   Add: "The engine is never network-facing; it runs as a child process on a UNIX socket."
3. **Component 1 (pager).** Replace "A small patch that could go upstream" with "A patch whose
   size and overlap with upstream's MoE cache (`--moe-cache-mib`, merged 2026-10-07) is
   measured in Phase 0; MIT-licensed; written from the RFC, the MIT PoC and papers, never from
   Apache-2.0 competitor source; all expert indices and file offsets validated at load; fuzzed
   in the gate."
4. **Component 2 (placement).** Split the sentence. "Base profiles are built by the project
   from public corpora and shipped only for Apache-2.0 and MIT models. User adaptation is
   stored locally as private data and is never uploaded or shared." For the prerouter: "trained
   by the project on public data; Edge0's weights are not reused (custom model licence)."
5. **Component 3 (control plane).** Add: "owns the only listener (loopback, per-install token,
   Host and Origin allow-lists, no CORS by default); downloads are revision-pinned and
   SHA-256-verified into a 0700 cache; a curated catalogue records each model's licence and
   hash; models outside it need an explicit flag." Replace "One binary through Homebrew" with
   "One signed and notarised binary with published checksums and build provenance, through the
   project's own tap first."
6. **Component 4 (gate).** Add: "The gate also runs a malformed-GGUF corpus, a pager fuzz
   target under ASan/UBSan, a secret scan and a licence check. Pull-request CI never runs on
   the owner's machine."
7. **Phase 0.** Add exit criteria: licence and reuse policy written (SEC-1); name decided or
   parked behind a constant; PoC extracted as a clean patch and sized (SEC-5). The spike runs
   the PoC server with an API key and `--cors-origins localhost`.
8. **Risks.** Add: fork security debt; model licences and mislabelled re-uploads; profile
   privacy; the name.
9. **Licence (new paragraph).** Apache-2.0 for the control plane and the repository as a
   whole: it carries an explicit patent grant from contributors and a NOTICE mechanism, and it
   matches colibrì and Edge0, so their users see no step down. MIT for the engine patch files,
   so they stay inbound-compatible with llama.cpp. The simpler alternative is MIT everywhere;
   I prefer the split because the techniques here are under active commercial research. No
   copyleft: it would end any upstream route.

**What must be designed in from day one, because retrofitting is expensive:** the process
boundary and who owns the listener; the directory layout (config, data, cache, models) with
permissions; the catalogue manifest (revision, hash, licence); the base/user profile split;
licence, provenance and notices; the upstream pin and `--version` provenance; the name behind
one constant; the signing identity; no telemetry. **What can wait:** a sandbox profile for the
engine, a persistent KV cache, non-loopback use with TLS, broader fuzzing, an SBOM.

**Naming criteria.** Not the name of an existing ML model, paper or tool; not a CLI binary
already on Homebrew; free as a GitHub organisation; free in Homebrew core; either free on npm
and PyPI or usable as a scoped package with a distinct binary; searchable together with "LLM";
no live mark in classes 9 or 42 after a register search. Quick check of candidates, 2026-11-26
(GitHub name search failed twice on a network error for all but `dunlin`, so GitHub collisions
are unverified for the rest; no trademark search was done for any of them):

| Candidate | npm | PyPI | Homebrew core | Note |
|---|---|---|---|---|
| `stint`, `budgie`, `pipit`, `siskin` | taken | taken | free (`siskin` unverified) | Budgie is also a Linux desktop environment |
| `avocet` | taken (1.0.0, 2026-08-31) | taken | free | GitHub user `avocet` exists |
| `dunlin` | taken, abandoned since 2017 | taken | free | Largest GitHub repository has 19 stars; the least crowded bird |
| `moepager` | free | free | free | Descriptive and collision-free, but narrow and awkward to say |
| `expertpager` | free | unverified | unverified | Same trade-off |

No short real word was free everywhere. The realistic bar is a free binary name, Homebrew
name and GitHub organisation, with a scoped npm package. None of these is cleared.

## 6. MVP feature candidates

| ID | Feature | User value | Effort | Risk | Priority |
|---|---|---|---|---|---|
| SEC-F1 | Secure-by-default local API: loopback, per-install token, Host/Origin allow-lists, engine on a UNIX socket | A web page or another user on the machine cannot use or read the model server | M | Token adds one step to client setup | Must |
| SEC-F2 | Verified, resumable model download: pinned revision, SHA-256, safe paths, atomic rename | A multi-GB file is the file that was published; no write outside the cache | M | Hub API changes | Must |
| SEC-F3 | Curated catalogue with revision, hash and base-model licence; `--allow-unverified` for anything else | Known-good models by default; the licence is visible before download | M | Catalogue upkeep falls on one person | Must |
| SEC-F4 | No telemetry, plus `--offline`; every network call documented | "Local" means local; usable in restricted environments | S | None | Must |
| SEC-F5 | Signed, notarised release with checksums and build provenance; `--version` prints the upstream commit and patch hash | Installs without Gatekeeper warnings; a user can tell which fixes they have | M | Needs a paid Apple Developer membership | Must |
| SEC-F6 | Upstream watcher and automated daily rebase with the gate | Security fixes arrive in days without manual work | M | Conflicts in the MoE cache area | Must |
| SEC-F7 | Pager hardening: load-time bounds validation, fuzz target, malformed-GGUF corpus in CI | A bad model file fails cleanly instead of corrupting memory | M | Fuzz time on hosted runners | Must |
| SEC-F8 | Private user profiles with `profile status`, `reset` and `export` | Speed from adaptation without a behavioural fingerprint leaving the machine | S now, M later | A base profile may give most of the gain, making this optional | Should |
| SEC-F9 | `doctor` command: bind address, auth state, data locations and permissions, pinned engine | One command answers "is my setup safe" and shortens bug reports | S | None | Should |
| SEC-F10 | `purge` command and data-at-rest policy (no prompts in logs, caches opt-in) | The user can remove everything derived from their conversations | S | None | Should |

## 7. Questions

**For the owner.**

1. Reputation or revenue? It decides whether the Qwen and Kimi "AI Work Assistant / Model as a
   Service" clauses can ever bind the project itself, and it weighs on the licence choice.
2. Is the engine patch meant to go upstream? If yes, MIT and clean-room separation from
   Apache-2.0 sources are mandatory rather than advisable.
3. Will you pay for an Apple Developer membership and hold the signing identity? Without it
   the only honest distribution is build-from-source.
4. Can you commit to the rebase SLA in SEC-4 for as long as binaries are published? If not, my
   verdict moves to "contribute upstream, ship no binary".
5. Is it acceptable that only catalogue models run by default and other hub repositories need
   an explicit flag?
6. May user-adapted profiles ever be shared? My rule for the MVP is no.
7. Budget for a lawyer on three points: the final name, profiles as derivative works of
   custom-licensed models, and patents before the prerouter.

**For other roles.**

- **ARC / INF:** one process or two? I need the engine as a separate child without credentials.
  How many files does the pager touch once rebased on master, and how much of it overlaps
  upstream's MoE cache — is a 72-hour security rebase realistic?
- **MLR:** how much does a hot-expert histogram reveal (can language or topic be classified
  from the counts), and does a base profile from public text capture most of the gain, so that
  user adaptation can be optional or dropped?
- **REL:** how does the TypeScript side become one binary, who patches the embedded runtime,
  can the engine child run under a macOS sandbox profile, and core formula or own tap?
- **QA:** can the gate run a malformed-GGUF corpus and sanitizer builds on hosted macOS
  runners within the time budget, with no pull-request job on the owner's laptop?
- **PRD / GTM:** does the token step in SEC-F1 hurt the first-run experience enough to need a
  helper that prints a ready-made client configuration? Is a descriptive name acceptable?
- **RED:** given SEC-4 and SEC-5, is a contribution to upstream's MoE cache a better vehicle
  than a product that must re-earn trust for every release?
