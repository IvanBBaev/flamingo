# ADR 0003 — A neutral, deterministic ranking rule for `plan`

- **Status:** Accepted (2026-11-29, W0-02); amended 2026-12-20 (W0-03, owner decision 2026-12-08)
- **Date:** 2026-11-28
- **Sources:** joint session CP1; improvement I-3; GTM-F6, MLR-F2 risks

## Context

A planner that favours its own run path is not neutral, and a planner that guesses from thin
data gives poor advice. Predictions break on unseen workloads.

Ranking by decode speed across models or quantizations would reward the smallest file
without accounting for answer quality. Until K2 measures that trade-off, `plan/1` ranks
configurations of one model file at a time.

## Decision

1. `plan` reads only committed rows (`results/rows/`), GGUF metadata, the host report and the
   user's budget. It never starts an engine and never uses the network.
2. Eligible rows: same Mac class (or a smaller-RAM class), `valid`, not `community` unless
   reproduced, CP6 peak ≤ budget minus a 1 GiB margin. The row's model SHA-256 must
   match the exact file selected by `--model <id>`, including its quantization.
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
6. `plan --mem N` requires `--model <id>`. Without it, exit 2 and list the catalogue IDs
   with eligible rows for this host and budget, checking each file independently. Explain
   that ranking across models requires a quality measure and is deferred to `plan/2`
   (W2-06). Never choose a model on the user's behalf.
7. Print the rule version in every plan. This amendment keeps `plan/1` because no version
   has shipped. Future rule changes require an ADR.

## Consequences

- At launch, many inputs return "no data". That is the honest answer and invites
  reproductions.
- Tests are snapshot tests over a fixed set of fixture rows.

## Revisit when

Revisit cross-model ranking in W2-06 when K2 provides quality measurements for `plan/2`.
Revisit interpolation if a fitted model beats it on held-out rows. That change needs a
new ADR and a labelled outcome kind.
