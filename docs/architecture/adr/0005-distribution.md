# ADR 0005 — Distribution through an own Homebrew tap, pure JS

- **Status:** Accepted (2026-11-29, W0-02; D3 = `memfit`, so the tap is named after it)
- **Date:** 2026-11-28
- **Sources:** joint session CP5; synthesis S-13, S-14; REL-F1, REL-F3, SEC-F5

## Context

homebrew-core is closed to formulas that bundle ggml. A signed engine bottle means our own
native build, which [ADR 0001](0001-no-engine-code.md) rules out. Hosted runners cannot run
Metal, and a self-hosted runner on a public repository executes fork PRs.

## Decision

1. An own tap (`<owner>/homebrew-<name>`) with one formula:
   - installs the esbuild bundle `memfit.mjs` and a shell wrapper;
   - `depends_on "node"` and `depends_on "llama.cpp"`; `vmtouch` is a recommended
     dependency;
   - no bottles, no compiled code.
2. Release: a tag triggers a hosted workflow that builds the bundle, computes sha256, attests
   provenance (GitHub artifact attestations), creates the GitHub release and opens a tap bump.
3. The engine range: `engine-llama` probes the installed `llama-server` and refuses outside
   the tested range. A nightly hosted job runs the contract test against brew `llama.cpp`
   (CPU, tiny GGUF) and fails loudly on a flag or API change. Users can `brew pin llama.cpp`.
4. No self-hosted runner. Metal measurements happen on the owner's Mac under `bench.lock`.
5. Security fixes ship within 72 h of a confirmed report (`SECURITY.md`).

## Consequences

- Nothing of ours needs notarisation. A direct-download binary is out of scope (Could, D6).
- Weekly `llama.cpp` bumps can break `run` between nightly runs. Fallback: a keg-only pinned
  `llama.cpp` formula in the tap, only if bumps break plans in practice.

## Revisit when

A direct-download or non-Homebrew channel is wanted.
