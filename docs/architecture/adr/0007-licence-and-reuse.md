# ADR 0007 — Licence and reuse policy

- **Status:** Accepted (2026-11-29, W0-02). Amended 2026-12-20 to change the project licence from Apache-2.0 to GPL-3.0-only.
- **Date:** 2026-11-28
- **Sources:** synthesis S-9; SEC-1; improvement §6 contamination risk

## Context

Parallel sessions work next to Apache-2.0 and other competitor projects. Copied or
closely paraphrased code would create licence and reputation risk for a tool whose value is
neutrality.

## Decision

1. **Project licence:** GPL-3.0-only. See `LICENSE` and `NOTICE`
   at the root.
2. **No competitor source in the working tree.** Competitor checkouts, if ever needed, live
   only in `~/Development/_temp/<purpose>/` or a session scratchpad, never in this repository
   or its worktrees. Sessions implementing a feature do not read competitor source.
3. **Recipes and the method document cite public behaviour only:** README, docs, `--help`
   output, release notes. Each recipe lists its sources.
4. **Reuse** of any third-party code needs an MIT / Apache-2.0 / BSD licence, the original
   notice kept in `NOTICE`, and an entry in `docs/third-party.md`.
5. **Models:** the default catalogue contains only models whose base licence is Apache-2.0 or
   MIT. Others need `--allow-unverified` and show their licence.
6. **Dependencies:** runtime dependencies are limited to `zod` ([overview §5](../overview.md));
   dev dependencies must be MIT / Apache-2.0 / BSD / ISC. `pnpm licenses list` runs in the gate.

## Consequences

- Wave stories cite this ADR; a story that seems to need competitor code stops and reports.
- The amendment leaves third-party licence requirements unchanged.

## Revisit when

The project licence changes, or a reuse request comes up.
