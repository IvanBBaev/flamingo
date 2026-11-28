# ADR 0009 — Protocol for parallel build sessions

- **Status:** Proposed (accepted in W0-02)
- **Date:** 2026-11-28
- **Sources:** joint session CP9 and its amendment; improvement §6; mvp-features §5

## Context

The MVP is built by up to four autonomous Opus 5.5 sessions working at the same time, plus the
owner for measurements. Without rules they collide on shared files (root manifest, lockfile,
CI, the command registry), on the one Mac that can measure, and on unfinished contracts.

## Decision

1. **One story per session.** A session claims exactly one roadmap row. The claim is a branch
   `wp/<id>` plus a worktree at `~/Development/_branches/flamingo-<id>`. A row whose branch
   exists is taken.
2. **At most four sessions** run at the same time.
3. **Hot files** may be edited only by P0-01, W0-01 and W0-02:
   - root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`;
   - `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc`;
   - `.github/workflows/*`, `scripts/gate.sh`;
   - `apps/cli/src/registry.ts`, `packages/contracts/src/index.ts`.

   P0-01 pre-creates every package skeleton (with its workspace dependencies), every CLI
   command stub, every workflow stub, every contract file and every `scripts/check-*.mjs`
   stub, so later stories never need to touch a hot file. A story that needs one stops and
   reports.
4. **No new dependencies** in wave stories. Only P0-01 and W0-01 change dependencies.
5. **File ownership:** each story lists the paths it owns. It writes only there, and reads
   other packages only through their `src/index.ts`.
6. **Contracts first:** until W0-01 freezes contracts v1, a Phase 0 story owns its contract
   file(s) ([data-contracts.md §1](../data-contracts.md)). After the freeze, any contract
   change is its own serial story.
7. **The gate needs no Metal:** `pnpm gate` runs on any Mac or Linux box. Engine behaviour is
   tested against FakeEngine. Real-engine tests are opt-in (`MEMFIT_REAL_ENGINE=1`) and never
   in the gate.
8. **Measurements are serial and the owner's:** anything that runs a real model on the Mac
   (`bench` on a real GGUF, calibration, K1, K2) needs the owner's go (D4), holds
   `~/.memfit/bench.lock`, and runs one at a time. Sessions never download models.
9. **Finish:** gate green in the worktree → rebase on `main` → gate green again → fast-forward
   merge → remove the worktree and delete the branch, in the same session. The only roadmap
   edit is the story's status cell; on a rebase conflict in the roadmap keep both status
   edits.
10. **Commit:** one commit per story, message `<ID>: <summary>` with an `AC:` line per met
    acceptance criterion. No AI attribution. Never push unless the owner asks.

## Consequences

- P0-01 is larger than a normal skeleton and is the single serial bottleneck at the start.
- After P0-01, four lanes run in parallel (P0-02, P0-03, P0-04, P0-12).
- Stories that hit an unforeseen hot-file need become owner decisions, not silent edits.

## Revisit when

Sessions repeatedly stop on hot files, or more than four sessions are wanted.
