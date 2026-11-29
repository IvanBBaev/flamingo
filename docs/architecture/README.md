# Architecture

Architecture of `memfit` (name decided in W0-02, D3) for the v0.1.0 MVP. Read in this order:

1. [overview.md](overview.md) — layers, process models, packages and their dependency graph,
   repository layout, tech stack, gate, data flow, cross-cutting rules.
2. [data-contracts.md](data-contracts.md) — every shared data shape (zod), versioning, owners,
   canonical JSON and ids.
3. [engine-contract.md](engine-contract.md) — how engines are probed, launched, observed and
   supervised; FakeEngine.

## Decision records

All nine were **Accepted** by the owner on 2026-11-29 (roadmap item W0-02).

| ADR | Decision |
|---|---|
| [0001](adr/0001-no-engine-code.md) | No engine code and no pager of our own |
| [0002](adr/0002-memory-metric.md) | The CP6 memory metric and how it is measured |
| [0003](adr/0003-neutral-ranking-rule.md) | A neutral, deterministic ranking rule for `plan` |
| [0004](adr/0004-local-listener-security.md) | Our process owns the only reachable listener |
| [0005](adr/0005-distribution.md) | Distribution through an own Homebrew tap, pure JS |
| [0006](adr/0006-subprocess-not-libllama.md) | Engines are subprocesses, never linked libraries |
| [0007](adr/0007-licence-and-reuse.md) | Licence and reuse policy |
| [0008](adr/0008-recipes-as-data.md) | Engine adapters for `bench` are data, not code |
| [0009](adr/0009-parallel-build-protocol.md) | Protocol for parallel build sessions |

## Related

- [MVP features](../analysis/mvp-features.md) — the 20 features this architecture serves.
- [Roadmap](../analysis/ROADMAP.md) — stories, dependencies and parallel lanes.
