# ADR 0008 — Engine adapters for `bench` are data, not code

- **Status:** Proposed (accepted in W0-02)
- **Date:** 2026-11-28
- **Sources:** improvement I-2; GTM-F2, RED-F1, RED-F4, GTM-F8

## Context

Adapters rot weekly: engines change flags and build steps. A neutral bench must let engine
authors correct how their engine is run, without reading our code.

## Decision

1. Each benched engine is a JSON recipe in `recipes/<id>.json`, validated against the
   `Recipe` schema ([data-contracts.md §3.2](../data-contracts.md)) in the gate.
2. The recipe holds: install hint (shown, never executed), version probe, launch argv
   template, health check, OpenAI-compatible API path, optional metrics path, licence,
   valid version range and public sources.
3. `bench` drives every engine the same way: spawn from the template, wait for health, run
   workloads over HTTP, stop. `packages/recipes` is the only code that interprets recipes.
4. Placeholders are fixed (`${model}`, `${port}`, `${ctx}`, `${capMib}`, `${threads}`); no
   shell, no command substitution.
5. Engine authors correct their recipe by pull request. That is the dispute process in
   `docs/method.md`.

## Consequences

- Adding an engine is a data change plus one validation run on the owner's Mac.
- An engine that needs more than spawn + HTTP (for example a GUI-only app) cannot be benched.
- `run` does not use recipes; it uses the `engine-llama` code adapter
  ([ADR 0006](0006-subprocess-not-libllama.md)).

## Revisit when

A widely used engine cannot be expressed as a recipe.
