# ADR 0006 — Engines are subprocesses, never linked libraries

- **Status:** Accepted (2026-11-29, W0-02)
- **Date:** 2026-11-28
- **Sources:** joint session (ARC, QA); QA-F2, QA-F3, ARC-F7

## Context

Linking `libllama` through a native addon or FFI would put native code and ABI churn into the
release, couple our process to engine crashes, and make the CP6 metric ambiguous (whose
footprint is it?).

## Decision

1. Every engine runs as a child process with an argv array, a scrubbed environment, and HTTP
   as the only interface.
2. One code adapter exists: `engine-llama`, for the supervised path. Benched engines use
   recipes ([ADR 0008](0008-recipes-as-data.md)).
3. The contract (probe, LaunchSpec, events, exit classes, stats) is
   [engine-contract.md](../engine-contract.md). FakeEngine implements it as a real child
   process so the gate exercises spawn, signals and exit classes.

## Consequences

- An engine crash or jetsam kill never takes our process down; it becomes an exit class.
- The CP6 metric is unambiguous: the engine's process tree plus the model file.
- Per-token control (custom samplers, logit hooks) is out of reach. Not needed by the MVP.

## Revisit when

Never for the MVP.
