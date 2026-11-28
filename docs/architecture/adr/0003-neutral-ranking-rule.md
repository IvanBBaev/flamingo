# ADR 0003 — A neutral, deterministic ranking rule for `plan`

- **Status:** Proposed (accepted in W0-02)
- **Date:** 2026-11-28
- **Sources:** joint session CP1; improvement I-3; GTM-F6, MLR-F2 risks

## Context

A planner that favours its own run path is not neutral, and a planner that guesses from thin
data gives poor advice. Predictions break on unseen workloads.

## Decision

1. `plan` reads only committed rows (`results/rows/`), GGUF metadata, the host report and the
   user's budget. It never starts an engine and never uses the network.
2. Eligible rows: same Mac class (or a smaller-RAM class), `valid`, not `community` unless
   reproduced, CP6 peak ≤ budget minus a 1 GiB margin.
3. Ranking, in order: decode median at the requested context (desc) → cold prefill (desc) →
   CP6 peak (asc) → engine install effort (brew formula first) → recipe id (stable tiebreak).
4. Outcomes:
   - **measured:** at least one eligible row; show it with its permalink;
   - **interpolated:** linear between two measured budgets of the same engine, model and Mac
     class; labelled; never extrapolated beyond the measured range;
   - **no data:** print the GGUF memory breakdown and the exact `bench` command that would
     produce the row; exit 2.
5. Any engine may win, including one `memfit run` cannot supervise and a resident model in
   another runtime. The printed command is that engine's own.
6. The rule has a version string (`plan/1`) printed in every plan. Changing it is an ADR.

## Consequences

- At launch, many inputs return "no data". That is the honest answer and invites
  reproductions.
- Tests are snapshot tests over a fixed set of fixture rows.

## Revisit when

There are enough rows that a fitted model beats interpolation on held-out rows; that needs a
new ADR and a labelled outcome kind.
