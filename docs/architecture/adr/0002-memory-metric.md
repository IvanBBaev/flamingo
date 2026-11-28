# ADR 0002 — The memory metric and how it is measured

- **Status:** Proposed (accepted in W0-02; calibrated by X1 / P0-08)
- **Date:** 2026-11-28
- **Sources:** joint session CP6; QA §5.3; improvement I-1; synthesis S-4

## Context

"tok/s at X GB" has no shared definition: four sources use four metrics, macOS cannot enforce a
memory budget, and the page cache hides miss cost on large-RAM machines. Node has no API for
`phys_footprint`, `mincore` or wired memory, and a native addon is ruled out
([ADR 0001](0001-no-engine-code.md), [ADR 0005](0005-distribution.md)).

## Decision

1. **CP6 metric:** the peak over the run of the summed `phys_footprint` of the engine process
   tree plus the resident pages of the model file, at a stated context including KV, sampled
   at ≥ 10 Hz.
2. **Clean run:** swap delta 0 and pressure `normal` throughout, otherwise the record is
   `INVALID`.
3. **Cache states:** `cold` (evicted and verified ≈ 0% residency), `warm`, `uncached`,
   `reference` (fully resident, used for parity).
4. **Enforcement:** `bench --enforced N` wires a ballast so that only N GB stay free; the
   record says `enforced`. Otherwise it says `unenforced, N GB free`.
5. **Measurement tools,** Apple or Homebrew only, no root at runtime:

   | Need | Primary | Fallback label |
   |---|---|---|
   | `phys_footprint` | `/usr/bin/footprint --sample 0.1 -j` | `top -stats mem`; then `rss-proxy` |
   | File residency | `vmtouch` | `residency-unknown` (row cannot be `cold`) |
   | Eviction | `vmtouch -e` | user-run `sudo purge` |
   | Ballast | `llama-server --mlock` on a filler GGUF | `vmtouch -l`; then `unenforced` |
   | Pressure / swap | `memory_pressure -Q`, `sysctl vm.swapusage`, `vm_stat` | — |

6. **One run per machine:** `~/.memfit/bench.lock` (an exclusive lock file with the holder's
   PID and start time). A second `bench` waits or exits.
7. **Headlines are relative:** engine X vs engine Y, same cap, same Mac. Rows labelled
   `rss-proxy`, `residency-unknown`, `unenforced`, `simulated-16GB` or `phase0` are never
   headlines.

## Consequences

- Phase 0 starts with calibration (X1): footprint vs Activity Monitor within 2%, eviction to
  ≈ 0%, ballast visible as wired and not swapped.
- Rows from different tools are not comparable; the label makes that visible.
- The owner's Mac (24 GB) can only simulate 16 GB; such rows are labelled until D5.

## Revisit when

X1 shows that a primary tool fails, or Apple ships an API that makes a tool unnecessary.
