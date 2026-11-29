# ADR 0001 — No engine code and no pager of our own

- **Status:** Accepted (2026-11-29, W0-02; owner decision D2)
- **Date:** 2026-11-28
- **Sources:** joint session CP2, CP3; synthesis S-1, S-3, S-7, S-17

## Context

v1 was an expert-paging fork of llama.cpp. Upstream merged an MoE expert cache (#29887) and its
author opened a disk-backed host tier (#33248). Four projects already pass the v1 Phase 0 bar.
A fork would cost 2–12 Opus hours a week to rebase, carry C++ security debt, and sit in the
owner's weakest language.

## Decision

1. The repository contains no C, C++, Objective-C, Metal or Rust code, and no fork of any
   engine.
2. Engine improvements go upstream as owner-written issues and at most one small PR (CP3).
3. The pager question is reopened only if all three CP2 criteria hold:
   - K1 fails for every stock engine and every open upstream branch;
   - the offline trace replay (X5) shows a gain that a static flag cannot reach;
   - a named human C++ reviewer is available.

## Consequences

- The product's value is measurement, planning and a secure supervised run path.
- `run` depends on what stock `llama-server` supports. Missing features are upstream issues.
- CI needs no native toolchain and no signing.
- A lint step fails the gate if a native source file appears (`*.c`, `*.cc`, `*.cpp`, `*.m`,
  `*.mm`, `*.metal`, `*.rs`, `binding.gyp`).

## Revisit when

The three CP2 criteria hold, recorded in `docs/decisions/`.
