# Roadmap — `memfit` v0.1.0 and the post-launch track

> **TL;DR.** 38 stories lead to the v0.1.0 launch (public `bench` + `plan`, 215 Opus 5.5
> hours) and 8 more form the post-launch track (`run` / `serve` / `connect`, gated by K2, and
> a quality-aware `plan/2`). One serial skeleton story (P0-01) pre-creates every shared file,
> so up to four sessions can then work in parallel without touching the same file.
> Measurements on the Mac are serial and need the owner's go-ahead (D4). The critical path is
> about 92 h plus machine time.
>
> Name `memfit` (D3, decided in W0-02). Architecture: [docs/architecture/](../architecture/README.md).
> Features: [mvp-features.md](mvp-features.md). Build protocol:
> [ADR 0009](../architecture/adr/0009-parallel-build-protocol.md).

<!-- release-progress:begin -->
## Release progress (Opus 5.5 hours)

> Maintained by the `%-relase-opus-5-5-persentage` skill. Unit: wall-clock hours
> of one autonomous Opus 5.5 session at this project's gate standard.
> Numbers are computed by the skill's script from the table below.

| | |
|---|---|
| Release target | `v0.1.0 — public bench + plan launch` (current CLI: `0.1.0-dev`, unreleased) |
| Progress | **55.3 %** — 119 h of 215 h earned |
| Remaining | **96 h** Opus 5.5 (92 h agent-ready once dependencies clear, 4 h blocked on the owner) |
| Blocked by | launch go-ahead (W2-02); P0-08 / P0-09 need the owner at the Mac (D4 given for X1–X3) |
| Calibration | Estimates from [mvp-features.md §2](mvp-features.md) (per-feature Opus 5.5 h); P0-01 (8 h) is done, its actual time was not measured (two sessions); P0-03 (8 h) took about 9 minutes, P0-02 (12 h) about 14 minutes and P0-04 (17 h) about 23 minutes of one session each, so agent-only stories run roughly 30 to 50 times faster than estimated; the estimates are kept as relative weights, because rescaling only the open rows would lift the percentage with no work done; P0-08, P0-09 and W2-02 are bound by machine and owner time, not by agent speed |
| Updated | 2026-12-26 at `b1ec401` |

| ID | Item | Source | Status | Est h | Depends on |
|---|---|---|---|---|---|
| P0-01 | Skeleton: workspace, every package, contract file, CLI stub, script and workflow pre-created | ADR 0009 §3 | `done` | 8 | — |
| P0-02 | `footprint` sampler + `host-probe` subset (F01) | mvp-features F01 | `done` | 12 | P0-01 |
| P0-03 | `recipes` package, schema and the first five recipes (F06) | mvp-features F06 | `done` | 8 | P0-01 |
| P0-04 | Bench runner, record, minimal FakeEngine, phase stubs (F02, F07) | mvp-features F02, F07 | `done` | 17 | P0-01 |
| P0-05 | Run validity, `bench.lock`, real sampler wiring (F03) | mvp-features F03 | `done` | 8 | P0-02, P0-04 |
| P0-06 | Cache states, eviction and ballast (F04) | mvp-features F04 | `done` | 8 | P0-02, P0-03, P0-04 |
| P0-07 | Parity column (F05) | mvp-features F05 | `done` | 10 | P0-04 |
| P0-08 | X1 measurement calibration on the owner's Mac | mvp-features §3 X1 | `open` | 3 | P0-05, P0-06 |
| P0-09 | X2 K1 engine gate + X3 parity runs (12–16 machine h) | mvp-features §3 X2, X3 | `open` | 7 | P0-07, P0-08, P0-21 |
| P0-15 | K1 decision record | joint session K1 | `open` | 2 | P0-09 |
| P0-16 | X6 upstream report draft (local-only) | mvp-features §3 X6 | `open` | 1 | P0-09 |
| P0-18 | Run evidence: in-run thermal, settle wait before each workload, engine start and workload timings | owner addition 2026-12-08; ADR 0002 §2 | `done` | 3 | P0-05, P0-06, P0-07 |
| P0-19 | `bench --dry-run`: pre-flight verdict, ballast size and time estimate without an engine | owner addition 2026-12-08; improvement I-6 | `done` | 2 | P0-18 |
| P0-20 | `bench --matrix`: serial cells with resume, session A/A and canary; `--cap-mib`, `--workload` | owner addition 2026-12-08; improvement I-6 | `done` | 8 | P0-19 |
| P0-21 | `bench --report` / `--compare`: Markdown tables, K1 table and deltas from records | owner addition 2026-12-08; REL-F8 | `done` | 4 | P0-20 |
| W0-02 | Owner: accept ADRs, choose the name (D3), confirm the licence; rename if needed | ADR 0001–0009 | done | 1 | — |
| W0-01a | Contracts v1 freeze, part 1: `gguf`, `net`, `catalogue` | data-contracts §1; owner decision 2026-12-23 | `done` | 2 | W0-02, W0-03, P0-33 |
| W0-01c | Contracts v1 freeze, gateway only: `GatewayConfig` | data-contracts §1; owner decision 2026-12-26 | `done` | 1 | W0-01a |
| W0-01b | Contracts v1 freeze, part 2: the bench record and every other contract | data-contracts §1 | `open` | 3 | P0-15, W0-01c |
| W0-03 | ADR 0003 amendment: `plan/1` ranks one model file | owner addition 2026-12-08; synthesis S-6 | `done` | 1 | — |
| W1-01 | Bench migration to contracts v1 | data-contracts §1 | `open` | 4 | W0-01b |
| W1-02 | `engine-llama` + FakeEngine lifecycle (F18) | mvp-features F18 | `open` | 10 | W0-01b |
| W1-03 | `doctor` (F08) | mvp-features F08 | `open` | 3 | W0-01b |
| W1-04 | `gguf-meta` reader (F12) | mvp-features F12 | `done` | 6 | W0-01a |
| W1-05 | `plan --mem N` (F13) | mvp-features F13 | `open` | 10 | W1-04, W1-10 |
| W1-06 | Gateway (F19 part 1) | mvp-features F19 | `done` | 8 | W0-01c |
| W1-07 | `net` module and privacy baseline (F16) | mvp-features F16 | `done` | 3 | W0-01a |
| W1-08 | Catalogue and verified pull (F14) | mvp-features F14 | `done` | 8 | W1-07 |
| W1-09 | Model store and import (F15) | mvp-features F15 | `done` | 6 | W1-08 |
| W1-10 | Results repository and checker (F09) | mvp-features F09 | `open` | 6 | W0-01b |
| W1-11 | Results site (F10) | mvp-features F10 | `open` | 10 | W1-10 |
| W1-12 | Method and dispute document (F11) | mvp-features F11 | `done` | 4 | W0-01a |
| W1-13 | Nightly engine compatibility job | ADR 0005 §3 | `open` | 3 | W1-02 |
| W1-14 | `bench --smoke`: recipe self-test for engine authors | owner addition 2026-12-08; ADR 0008 §5 | `open` | 3 | W1-01 |
| W1-15 | `bench --reproduce <row>`: repeat a published row and write a `community` row | owner addition 2026-12-08; joint session K3 | `open` | 6 | W1-10, W1-14 |
| W1-16 | Site: memory chart per row, wanted rows, engine-version trend | owner addition 2026-12-08; GTM-F5 | `open` | 4 | W1-08, W1-11 |
| W2-01 | Homebrew tap and release pipeline (F17) | mvp-features F17 | `open` | 8 | W1-01, W1-03, W1-05, W1-08, W1-09, W1-15 |
| W2-02 | Launch measurements and results page go-live | joint session launch gate | `blocked-owner` | 4 | W2-01, W1-11, W1-12, W1-16 |

### History
- 2026-11-28 `a5b007f` — 0 %, 184 h left (first run; 28 items from mvp-features.md and the architecture docs; post-launch track kept outside the release table)
- 2026-11-29 `4bd5aac` — 0.5 %, 183 h left (+0.5 pp; W0-02 done: ADRs accepted, D3 = memfit, Apache-2.0; D4 given for X1–X3, so P0-08 / P0-09 open; P0-01 in progress in another session)
- 2026-12-02 `de96538` — 4.9 %, 175 h left (+4.4 pp; P0-01 done: skeleton merged, gate green on a clean export of the tree; P0-02, P0-03, P0-04 and post-launch P0-12 are unblocked)
- 2026-12-02 `b4ec5a7` — 9.2 %, 167 h left (+4.3 pp; P0-03 done: recipes package and the first five recipes merged, gate green with 85 tests; no re-estimates)
- 2026-12-02 `2c26f88` — 15.8 %, 155 h left (+6.6 pp; P0-02 done: footprint sampler and host-probe hardware / memory subset merged, gate green, real-tool check within 0.7 % of `footprint <pid>`; no re-estimates)
- 2026-12-02 `dcfacb8` — 25 %, 138 h left (+9.2 pp; P0-04 done: bench runner, sealed bench record and minimal FakeEngine merged, gate green with 178 tests, medians within about 2 % of FakeEngine's scripted rates; P0-05, P0-06, P0-07 and P0-11 are unblocked; no re-estimates: the three timed stories ran 30 to 50 times under their estimates, which stay as relative weights)
- 2026-12-02 `8918d95` — 39.1 %, 112 h left (+14.1 pp; P0-05, P0-06 and P0-07 done: run validity with `bench.lock` and the real sampler, cache states with the `--enforced` ballast, and the parity column are merged, gate green with 450 tests; the cache and ballast paths ran only against fakes, real `vmtouch` and `llama-server --mlock` are first exercised in P0-08; post-launch P0-11 is merged too, outside this table; next are the owner-run P0-08 and P0-09; no re-estimates)
- 2026-12-08 `7877c80` — 33.5 %, 143 h left (−5.6 pp; scope growth by owner decision, no status change: +31 h in eight new rows, P0-18 to P0-21 (bench run evidence, `--dry-run`, `--matrix`, `--report` / `--compare`), W0-03 (ADR 0003 amendment) and W1-14 to W1-16 (`--smoke`, `--reproduce`, site chart / wanted rows / trend); P0-09 now also waits for P0-21, W0-01 for W0-03, W2-01 for W1-15 and W2-02 for W1-16; post-launch W2-06 added outside this table; no re-estimates)
- 2026-12-20 `a998818` — 41.9 %, 125 h left (+8.4 pp, −18 h). P0-18 through P0-21 and W0-03 passed the merge gate. The original weights remain unchanged. X1 needs a quiet Mac with no swap in use.
- 2026-12-24 `9c08eda` — 55.3 %, 96 h left (+13.4 pp, −29 h; W0-01a, W1-04, W1-07, W1-08, W1-09 and W1-12 done, gate green; the measurement hardening P0-22 to P0-35 is merged too, outside this table; every open row now waits, directly or through its dependencies, for P0-08 on a quiet Mac; no re-estimates)
- 2026-12-26 `b1ec401` — 55.3 %, 96 h left (±0 pp; owner decision: `GatewayConfig` is frozen before K1, so the 4 h of W0-01b are divided into W0-01c (1 h) and W0-01b (3 h) and W1-06 waits only for W0-01c; no other re-estimates)
<!-- release-progress:end -->

## 1. Post-launch track (target v0.2.0: K2 + supervised run path)

Not part of the v0.1.0 percentage. P0-11 and P0-12 can start right after their dependencies
and fill idle lanes while the owner runs Phase 0 measurements. P0-13 may run before launch if
the machine is free.

| ID | Item | Source | Status | Est h | Depends on |
|---|---|---|---|---|---|
| P0-11 | K2 evaluation harness | mvp-features §3 X4 | `done` | 8 | P0-04 |
| P0-12 | K2 task set (~100 own TS / Node tasks) | mvp-features §3 X4 | `done` | 10 | P0-01 |
| P0-13 | X4 K2 run (30–40 machine h) | mvp-features §3 X4 | `blocked-owner` | 6 | P0-09, P0-11, P0-12 |
| P0-17 | K2 decision record | joint session K2 | `open` | 2 | P0-13 |
| W2-03 | Supervisor, `run` / `serve` (F19 part 2) | mvp-features F19 | `open` | 10 | P0-17, W1-02, W1-05, W1-06 |
| W2-04 | `connect <agent>` (F20) | mvp-features F20 | `open` | 10 | W2-03 |
| W2-05 | K3 tracking record | joint session K3 | `blocked-owner` | 1 | W2-02 |
| W2-06 | Quality rows and `plan/2` (ranking across models) | owner addition 2026-12-08; synthesis S-6 | `open` | 6 | P0-17, W1-05, W1-10 |

**Conditional (not rows yet):**

- **X5 trace replay** (4 machine h, ~4 Opus h). Added as row `P0-14`, depending on P0-09, only
  if K1 fails for every stock engine. It feeds CP2 criterion 2
  ([ADR 0001](../architecture/adr/0001-no-engine-code.md)).
- **K1 says stop** (P0-15): the owner removes the Wave 1 / Wave 2 rows or rewrites the
  release target; sessions never do this on their own. Work merged before K1 under the
  owner decisions of 2026-12-23 and 2026-12-26 (W0-01a, W0-01c and the stories behind them)
  stays in the tree until the owner decides what to keep.
- **K2 fails** (P0-17): W2-03 and W2-04 are removed with a History note; v0.1.0 is unaffected.

## 2. Waves and concurrency

At most **four** sessions at once. Measurement stories run one at a time, under
`~/.memfit/bench.lock`, with the owner present.

| Step | Sessions in parallel | Notes |
|---|---|---|
| 1 | P0-01 | Alone. Everything else waits for it. |
| 2 | P0-02 · P0-03 · P0-04 · P0-12 | Four independent lanes. |
| 3 | P0-05 · P0-06 · P0-07 · P0-11 | Each owns one bench phase directory. |
| 3a | P0-18 → P0-19 → P0-20 → P0-21 · W0-03 | The four P0 stories share one lane and run in this order: each edits `packages/bench`. Agent-only; not while a measurement runs on the Mac. |
| 3b | W0-01a → W1-04 · W1-07 · W1-12 | Before K1 by owner decision of 2026-12-23: contracts and stories that no measurement can change. W1-08 and W1-09 follow W1-07. Agent-only. |
| 3c | W0-01c → W1-06 | Before K1 by owner decision of 2026-12-26: the gateway rests on ADR 0004 only. Agent-only. |
| 3d | Round 4: P0-38 · P0-39, then up to four of its lanes at once | Before K1, asked for by the owner on 2026-12-26: 37 rows outside the release table, cut into lanes with separate files (see "Round 4: parallel lanes before K1"). Sessions start with an ID. Agent-only; not while a measurement runs on the Mac. |
| 4 | Owner: P0-08 → P0-09 (W0-02 at any time) | Serial on the Mac; needs D4. P0-09 waits for P0-21. |
| 5 | P0-15 · P0-16 | Short; can share a step. |
| 6 | W0-01b | Alone (edits the contracts index, a hot file). |
| 7 | W1-01 · W1-02 · W1-10 | |
| 8 | W1-03 | |
| 9 | W1-05 · W1-11 · W1-14 | |
| 10 | W1-13 · W1-15 · W1-16 | Post-launch P0-13 / P0-17 take a lane when one is free. |
| 11 | W2-01 → W2-02 | W2-02 is owner-led. |

**Critical path (≈ 92 h + machine time):**
P0-01 (8) → P0-04 (17) → P0-07 (10) → P0-18 (3) → P0-19 (2) → P0-20 (8) → P0-21 (4) →
P0-09 (7, + 12–16 machine h) → P0-15 (2) → W0-01b (3) → W1-10 (6) → W1-05 (10) →
W2-01 (8) → W2-02 (4). W1-04, W1-07, W1-08, W1-09 and W1-12 no longer wait for K1
(owner decision 2026-12-23, see W0-01a), nor does W1-06 (2026-12-26, see W0-01c).

The long pole is not code: it is D4 and the machine hours of P0-09. Until the owner gives D4,
only steps 1–3 and the post-launch harness stories can move.

## 3. Ownership and hot files

**Hot files** — only P0-01, W0-01a, W0-01b and W0-02 edit them. Anyone else stops and reports:

- root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`,
  `eslint.config.mjs`, `.prettierrc`, `.gitignore`;
- `.github/workflows/*` (P0-01 writes them complete; each job only calls a script);
- `scripts/gate.sh`;
- `apps/cli/src/registry.ts`, `packages/contracts/src/index.ts`;
- every `packages/*/package.json` and `apps/*/package.json` (dependencies are fixed by P0-01).

Round 4 has one more editor: P0-38, its skeleton story, for the hot files its **Owns** names.
It runs before every lane of the round, as P0-01 ran before the first wave.

One planned exception after the freeze: W2-06 adds a contract, so it is the dedicated serial
contract story that [data-contracts §1](../architecture/data-contracts.md) asks for. It runs
alone and may edit `packages/contracts/src/index.ts`.

This roadmap file is shared too, but a story changes **only its own status cell** (see §4).

**Ownership matrix.** A story writes only inside the paths it owns. `<pkg>/**` includes
`src/`, `test/` and `README.md` of that package, never its `package.json`.

| Story | Owns |
|---|---|
| P0-01 | everything at the root; skeletons of every package and app; `apps/cli/src/commands/*.ts` stubs; `packages/contracts/src/canonical.ts`; `scripts/*`; `.github/workflows/*`; `LICENSE`, `NOTICE` |
| P0-02 | `packages/footprint/**`; `packages/host-probe/src/{hardware,memory}/**`; contracts `memory.ts`, `host-report.ts` |
| P0-03 | `packages/recipes/**`; `recipes/*.json`; contracts `recipe.ts` |
| P0-04 | `packages/bench/src/{workloads,runner,record,client,sampling}/**`, `packages/bench/src/index.ts`, phase stub files; `packages/engine-fake/**`; contracts `bench-record.ts`; `apps/cli/src/commands/bench.ts` |
| P0-05 | `packages/bench/src/phases/validity/**`, `packages/bench/src/lock/**`, `packages/bench/src/sampling/**`; contracts `validity.ts` |
| P0-06 | `packages/bench/src/phases/cache/**`; contracts `cache-state.ts` |
| P0-07 | `packages/bench/src/phases/parity/**`; contracts `parity.ts` |
| P0-08 | `docs/results/phase0/x1-calibration.md` |
| P0-09 | `docs/results/phase0/{x2-k1,x3-parity}.md`; `results/rows/**` (rows labelled `phase0`) |
| P0-15 | `docs/decisions/k1.md` |
| P0-16 | `docs/ai/upstream-x6.md` (local-only, in the main checkout) |
| P0-18 | `packages/bench/**`; `packages/host-probe/src/hardware/**`; contracts `validity.ts`, `bench-record.ts` |
| P0-19 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| P0-20 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| P0-21 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| W0-02 | ADR status lines; name change across the repo if D3 ≠ `memfit`; `LICENSE` if the licence changes |
| W0-01a | `packages/contracts/src/{gguf,net,catalogue,index}.ts`; `packages/contracts/scripts/**`; `packages/contracts/test/**`; `docs/architecture/data-contracts.md` (§1, §2 and the sections of the three contracts) |
| W0-01c | `packages/contracts/src/gateway.ts`; `packages/contracts/scripts/**`; `packages/contracts/test/**`; `docs/architecture/data-contracts.md` (§1, §2 and a new §3.11) |
| W0-01b | `packages/contracts/**` (all files); hot files if a dependency is missing |
| W0-03 | `docs/architecture/adr/0003-neutral-ranking-rule.md`; `docs/architecture/data-contracts.md` §3.6 |
| W1-01 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| W1-02 | `packages/engine-llama/**`; `packages/engine-fake/**` |
| W1-03 | `packages/host-probe/src/{engines,doctor}/**`, `packages/host-probe/src/index.ts`; `apps/cli/src/commands/doctor.ts` |
| W1-04 | `packages/gguf-meta/**` |
| W1-05 | `packages/planner/**`; `apps/cli/src/commands/plan.ts` |
| W1-06 | `packages/gateway/**` |
| W1-07 | `packages/net/**`; `docs/privacy.md` |
| W1-08 | `packages/models/src/{catalogue,pull}/**`, `packages/models/src/index.ts`; `catalogue/models.json`; `apps/cli/src/commands/pull.ts` |
| W1-09 | `packages/models/src/{store,import,guard}/**`; `apps/cli/src/commands/{models,import}.ts` |
| W1-10 | `packages/results/**`; `results/README.md` |
| W1-11 | `apps/site/**` |
| W1-12 | `docs/method.md` |
| W1-13 | `scripts/nightly-compat.mjs` (body only); `packages/engine-llama/test/contract/**` |
| W1-14 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| W1-15 | `packages/bench/**`; `apps/cli/src/commands/bench.ts` |
| W1-16 | `apps/site/**` |
| W2-01 | `packaging/homebrew/**`; `README.md`; `SECURITY.md`; `CHANGELOG.md` |
| W2-02 | `results/rows/**` (launch rows); `docs/results/launch.md` |
| P0-11 | `research/k2-eval/src/**` |
| P0-12 | `research/k2-eval/tasks/**` |
| P0-13 | `docs/results/phase0/x4-k2.md` |
| P0-17 | `docs/decisions/k2.md` |
| W2-03 | `packages/supervisor/**`; `apps/cli/src/commands/{run,serve}.ts` |
| W2-04 | `packages/connect/**`; `apps/cli/src/commands/connect.ts` |
| W2-05 | `docs/decisions/k3.md` |
| W2-06 | `docs/architecture/adr/0010-quality-in-plan.md`; `packages/contracts/**`; `packages/planner/**`; `packages/results/**`; `research/k2-eval/src/**`; `results/quality/**` |

Stories that share a package (P0-02 / W1-03, P0-04..P0-07 / W1-01, P0-04 / W1-02,
W1-08 / W1-09, W1-11 / W1-16, and the bench chain P0-18 → P0-19 → P0-20 → P0-21 → W1-01 →
W1-14 → W1-15) are ordered by dependencies or split by subdirectory, so no two parallel
stories write the same file.

## 4. Session protocol

Every session follows [ADR 0009](../architecture/adr/0009-parallel-build-protocol.md):

1. Start with `%-start-on-roadmap` (or `node ~/.claude/skills/%-start-on-roadmap/scripts/start.mjs claim`).
   The claim is branch `wp/<id>` with a worktree at `~/Development/_branches/flamingo-<id>`.
2. Read this file's section for the story, then only the documents it lists under **Reads**.
3. Write only inside **Owns**. Need a hot file, a new dependency, or another story's path?
   Commit what is safe, do not merge, stop and report.
4. Never download a model and never run a real engine on Metal unless the story is a
   measurement story the owner has unblocked.
5. `pnpm gate` green → commit `<ID>: <summary>` with one `AC:` line per acceptance
   criterion → a separate commit that changes only this story's status cell to exactly
   `done` (the progress script accepts nothing else; the sha lives in the commit and in
   the History line) → `start.mjs merge --gate "pnpm gate" --worktree <path>`.
6. On a rebase conflict in this file, keep both status edits.
7. Never push. Never touch `CLAUDE.md`, `WORKLOG.md`, `.claude/` or `docs/ai/` in a commit.

**Owner actions** (only the owner can unblock these rows):

| Story | Owner action |
|---|---|
| W0-02 | Accept or amend ADR 0001–0009; pick the name (D3); confirm Apache-2.0 |
| P0-08 | Give D4; close heavy apps (D8); run one `sudo purge` if eviction fails |
| P0-09 | Approve the ~41 GB downloads (D4); start overnight batches; repeat on a second day |
| P0-13 | Approve the K2 downloads and the 30–40 machine hours |
| W2-02 | Approve the launch numbers and the go-live; any post goes through `launch-marketing` and the owner's explicit yes |
| W2-05 | Record stars, reproductions and maintainers at day 21 |
| W2-06 | Accept or amend ADR 0010 before any code of the story is merged |

When an owner action is done, the owner sets the row to `open` (session work remains) or
`done` (nothing left).

## 5. Stories

Each story lists: feature · wave · estimate · dependencies; the paths it **owns**; what it
**reads**; what to **build**; acceptance criteria (**AC**); the **gate**; and when to **stop**.
Unless stated otherwise the gate is `pnpm gate`.

### P0-01 — Skeleton with every shared file pre-created

**Feature:** all · **Wave:** P0 · **Est:** 8 h · **Deps:** —

- **Owns:** see §3.
- **Reads:** [overview.md](../architecture/overview.md) §3–§6, [data-contracts.md](../architecture/data-contracts.md) §1–§2 and §4, ADR 0005, 0007, 0009.
- **Build:**
  - pnpm 10 workspace; Node ≥ 22; TS strict, ESM, NodeNext; `tsconfig.base.json`.
  - Dev dependencies (the full set; later stories add none): `typescript`, `vitest`,
    `@vitest/coverage-v8`, `eslint`, `typescript-eslint`, `eslint-plugin-boundaries`,
    `prettier`, `esbuild`, `fast-check`, `@types/node`. Runtime: `zod` only.
  - Every package and app from overview §3 with `package.json` (`private: true`, `@memfit/*`,
    declared workspace dependencies), `tsconfig.json`, `src/index.ts` exporting typed stubs
    that throw `NotImplemented`, and one smoke test.
  - `packages/contracts/src/`: one file per contract from data-contracts §2 with a
    placeholder schema and the `v0` marker; `index.ts` re-exporting all of them;
    `canonical.ts` fully implemented (canonical JSON + sha256 id) with tests.
  - `apps/cli`: `registry.ts` listing every command (`bench`, `doctor`, `plan`, `pull`,
    `models`, `import`, `run`, `serve`, `connect`); one stub file per command that prints
    "not implemented" and exits 2; `--version`, `--help`.
  - ESLint: the package graph from overview §3 as boundary rules; a network rule (only `net`
    may import `node:http`/`node:https` request APIs, `node:net` connect or use `fetch`; the
    gateway may create a server); a spawn rule (only the packages listed in overview §3
    rule 4 may import `node:child_process`); a native-file ban (ADR 0001).
  - `scripts/gate.sh` running the seven steps of overview §6; `scripts/check-results.mjs`
    and `scripts/check-recipes.mjs` that call `checkAll()` from `@memfit/results`,
    `@memfit/recipes` and `@memfit/models` (stubs return ok); `scripts/nightly-compat.mjs`
    stub.
  - Workflows, complete, each job only calling `pnpm gate` or a script: `ci.yml` (gate on
    `macos-latest`), `results.yml` (check-results on PRs touching `results/`),
    `nightly-compat.yml` (cron, calls `scripts/nightly-compat.mjs`), `release.yml` (tag →
    `packaging/homebrew/release.mjs`, `actions/attest-build-provenance`, GitHub release),
    `pages.yml` (builds `apps/site`, deploys to Pages on `main`). Pin actions by SHA;
    `permissions:` minimal per job.
  - `.gitignore` with `node_modules/`, `dist/`, `results/local/`, `.env*` except
    `.env.example`. `LICENSE` (GPL-3.0-only per amended ADR 0007) and `NOTICE`.
  - esbuild bundle `dist/memfit.mjs` from `apps/cli`.
- **AC:**
  1. `pnpm gate` is green on a clean clone.
  2. `node dist/memfit.mjs --version` prints the version; every registered command exits 2
     with "not implemented".
  3. A test import from `packages/planner` into `packages/gateway` fails lint; a
     `child_process` import in `packages/planner` fails lint; a `.c` file fails the gate.
  4. `canonical.ts` gives the same id for objects with reordered keys, with tests.
  5. No later story in this roadmap needs to edit a hot file (check each **Owns** list).
- **Stop if:** a dependency outside the list seems necessary (owner decision).

### P0-02 — `footprint` sampler and `host-probe` subset

**Feature:** F01 (+ part of F08) · **Wave:** P0 · **Est:** 12 h · **Deps:** P0-01

- **Owns:** `packages/footprint/**`; `packages/host-probe/src/{hardware,memory}/**`; contracts `memory.ts`, `host-report.ts`.
- **Reads:** ADR 0002; data-contracts §3.1, §3.5.
- **Build:**
  - `MemorySample` / `MemorySeries` v0 schemas; `HostReport` v0 (chip, RAM, swap, wire
    limit, Metal device name, OS, power source, thermal state, free disk, `macClass`).
  - Sampler: spawns `/usr/bin/footprint --sample 0.1 -j` for a PID tree (tree from `ps`),
    parses `phys_footprint`, adds model-file residency from `vmtouch`, swap from
    `sysctl vm.swapusage`, pressure from `memory_pressure -Q`, compressor from `vm_stat`.
    Emits peak and series at ≥ 10 Hz.
  - Fallbacks with labels: `top -stats mem` → `rss-proxy`; no `vmtouch` → `residency-unknown`.
  - Parsers are pure functions tested on recorded tool output (fixtures in `test/fixtures/`).
    Real-tool tests run only with `MEMFIT_REAL_TOOLS=1`.
- **AC:**
  1. Peak and series computed correctly for a fixture of three processes over 30 samples.
  2. Each fallback produces the right label; a missing tool never throws.
  3. With `MEMFIT_REAL_TOOLS=1` on a Mac, sampling the test process itself reports a
     footprint within 10 % of `footprint <pid>`.
  4. All spawns use argv arrays; no shell strings.
- **Stop if:** `footprint -j` is missing on the current macOS (report; fallback becomes primary).

### P0-03 — Recipes package and the first five recipes

**Feature:** F06 · **Wave:** P0 · **Est:** 8 h · **Deps:** P0-01

- **Owns:** `packages/recipes/**`; `recipes/*.json`; contracts `recipe.ts`.
- **Reads:** ADR 0007, 0008; data-contracts §3.2.
- **Build:**
  - `Recipe` v0 schema (`.strict()`), loader, placeholder expansion (`${model}`, `${port}`,
    `${ctx}`, `${capMib}`, `${threads}` only), generic launch (argv), health wait with
    timeout, version probe, `checkAll()` for the gate.
  - Recipes: `llama-cpp-brew`, `llama-cpp-master`, `llama-cpp-pr33248`, `bigmoeonedge`,
    `colibri-metal`. Each cites public sources only (README, `--help`, release notes) and
    gives its licence and version range. Install hints are text, never executed.
- **AC:**
  1. All five recipes validate; a recipe with an unknown key or a `$(…)` / backtick in any
     argv element fails `check-recipes`.
  2. Placeholder expansion is pure and snapshot-tested.
  3. Launching a recipe that points at FakeEngine (test fixture recipe) reaches healthy and
     stops cleanly.
- **Stop if:** an engine cannot be expressed as spawn + HTTP (record it; do not add code paths).

### P0-04 — Bench runner, record and minimal FakeEngine

**Feature:** F02, F07 · **Wave:** P0 · **Est:** 17 h · **Deps:** P0-01

- **Owns:** `packages/bench/src/{workloads,runner,record,client,sampling}/**`, `packages/bench/src/index.ts`, the three phase stub files; `packages/engine-fake/**`; contracts `bench-record.ts`; `apps/cli/src/commands/bench.ts`.
- **Reads:** overview §2.1; data-contracts §3.3; engine-contract §7.
- **Build:**
  - FakeEngine as a real child process: `/health`, `/v1/chat/completions` (SSE and plain,
    with logprobs), deterministic tokens from a seed, flags `--decode-rate`,
    `--prefill-rate`, `--diverge-at`, `--rss-mib` (allocates and touches memory).
  - OpenAI-compatible client with our own clock (TTFT, per-token times).
  - Workloads: decode at 8K and 32K, cold prefill on a 12k prompt, warm TTFT at 16k,
    sustained rate; N repetitions; median / minimum / spread.
  - `BenchRecord` v0 with environment fingerprint, raw samples, labels, the exact command,
    `id` / `hash` via `canonical.ts`. Rows are labelled `phase0`.
  - Phase hooks with stable signatures: `phases/validity/index.ts`, `phases/cache/index.ts`,
    `phases/parity/index.ts` (stubs return "not run"); `sampling/index.ts` with an
    injectable sampler (a fake by default).
  - `bench` CLI: parses all flags up front (`--recipe`, `--model`, `--ctx`, `--reps`,
    `--cache cold|warm|uncached|reference`, `--enforced <GB>`, `--parity`, `--out`) and
    passes them to the phases.
- **AC:**
  1. `memfit bench --recipe <fake fixture> --model <dummy> --reps 3` writes a record that
     validates, with medians matching FakeEngine's configured rates within 5 %.
  2. Record ids are stable across runs with identical inputs except timestamps (excluded
     from the hash by contract).
  3. Phase stubs are called in order and their "not run" results appear in the record.
- **Stop if:** a workload needs an engine-specific API (keep it OpenAI-compatible; report).

### P0-05 — Run validity, lock and sampler wiring

**Feature:** F03 · **Wave:** P0 · **Est:** 8 h · **Deps:** P0-02, P0-04

- **Owns:** `packages/bench/src/phases/validity/**`, `packages/bench/src/lock/**`, `packages/bench/src/sampling/**`; contracts `validity.ts`.
- **Reads:** ADR 0002 §2, §6; data-contracts §3.4.
- **Build:**
  - `~/.memfit/bench.lock`: exclusive create, holder PID + start time, stale detection by
    PID liveness; a second bench waits (`--wait`) or exits 2.
  - Pre-flight: AC power, thermal state, free RAM, swap, background load; any failure marks
    the record `INVALID` with a reason (never silently dropped).
  - Wire the real `footprint` sampler into `sampling/`; swap delta ≠ 0 or pressure ≠ normal
    during the run → `INVALID`.
  - A/A support: run the same recipe twice and record the spread; a canary recipe check.
- **AC:**
  1. Two concurrent bench processes: exactly one runs; the other waits or exits 2.
  2. A stale lock from a dead PID is taken over, with a warning.
  3. Injected swap growth in the sampler fake yields `INVALID: swap delta`.
- **Stop if:** the lock needs a native API.

### P0-06 — Cache states, eviction and ballast

**Feature:** F04 · **Wave:** P0 · **Est:** 8 h · **Deps:** P0-02, P0-03, P0-04

- **Owns:** `packages/bench/src/phases/cache/**`; contracts `cache-state.ts`.
- **Reads:** ADR 0002 §3–§5.
- **Build:**
  - `cold`: `vmtouch -e` on the model file, then verify residency ≈ 0 %; fallback message
    asking for `sudo purge`; without `vmtouch` the run cannot be `cold`.
  - `warm`, `uncached`, `reference` (fully resident, verified).
  - Ballast for `--enforced N`: write a filler GGUF of the computed size into
    `~/.memfit/run/`, start `llama-server --mlock` on it through the `llama-cpp-brew`
    recipe, verify it shows as wired and not swapped; fallback `vmtouch -l`; otherwise
    label `unenforced, N GB free`. Always tear the ballast down, also on SIGINT.
- **AC:**
  1. With fakes: each state yields the right label; a failed eviction can never be `cold`.
  2. Ballast size = RAM − N − measured baseline, unit-tested.
  3. SIGINT during a ballast run leaves no child process and no filler file.
- **Stop if:** wiring the ballast needs root.

### P0-07 — Parity column

**Feature:** F05 · **Wave:** P0 · **Est:** 10 h · **Deps:** P0-04

- **Owns:** `packages/bench/src/phases/parity/**`; contracts `parity.ts`.
- **Reads:** data-contracts §3.4; mvp-features F05.
- **Build:** temperature-0 runs against the engine's own `reference` state: agreement length,
  top-1 agreement, KL and PPL delta when logprobs exist, A/A bound; bit-exact mode for the
  same path and batch size.
- **AC:**
  1. FakeEngine with `--diverge-at 40` yields agreement length 40.
  2. Identical runs yield bit-exact `true`; missing logprobs yield `KL: n/a`, not 0.
  3. KL computed on a fixture matches a hand-computed value to 1e-6.
- **Stop if:** an engine returns no tokens in a comparable form.

### P0-08 — X1 measurement calibration

**Feature:** X1 · **Wave:** P0 · **Est:** 3 h · **Deps:** P0-05, P0-06 · owner-run

- **Owns:** `docs/results/phase0/x1-calibration.md`.
- **Reads:** ADR 0002; mvp-features §3.
- **Build:** footprint vs Activity Monitor (within 2 %), eviction to ≈ 0 %, ballast visible as
  wired and not swapped, A/A spread. Uses a small model already on disk or one the owner
  approves.
- **AC:** the report states pass / fail per check with raw numbers and commands.
- **Stop if:** a primary tool fails: record it and propose an ADR 0002 amendment for the owner.

### P0-09 — X2 K1 engine gate and X3 parity runs

**Feature:** X2, X3 · **Wave:** P0 · **Est:** 7 h + 12–16 machine h · **Deps:** P0-07, P0-08, P0-21 · owner-run

- **Owns:** `docs/results/phase0/{x2-k1,x3-parity}.md`; `results/rows/**` (labelled `phase0`).
- **Reads:** joint-session K1 definition; mvp-features §3.
- **Build:** the five recipes, Qwen3.6-35B-A3B UD-Q4_K_M, 12 GB background load, cap ≤ 8.0 GiB,
  8K / 32K decode, cold 12k prefill, parity; two days. Each night is one `bench --matrix`
  file (P0-20); the tables of both reports come from `bench --report --k1` and the
  day-to-day check from `bench --compare` (P0-21).
- **AC:** every K1 number with its row permalink; INVALID runs listed with reasons.
- **Stop if:** downloads are not approved (D4).

### P0-15 — K1 decision record

**Feature:** K1 · **Wave:** P0 · **Est:** 2 h · **Deps:** P0-09

- **Owns:** `docs/decisions/k1.md`.
- **Reads:** `docs/results/phase0/x2-k1.md`, `x3-parity.md`.
- **Build:** pass / fail per K1 criterion, the decision (go / conditional / stop), and
  consequences for Wave 1 (including whether X5 is needed).
- **AC:** each criterion cites a row; the decision is marked "proposed" for the owner.
- **Stop if:** results are ambiguous: present the options; the owner decides.

### P0-16 — X6 upstream report draft

**Feature:** X6 · **Wave:** P0 · **Est:** 1 h · **Deps:** P0-09

- **Owns:** `docs/ai/upstream-x6.md` (local-only; written in the main checkout, never committed).
- **Reads:** `docs/results/phase0/x2-k1.md`.
- **Build:** facts and numbers for #33248 / #23440 on M5, for the owner to rewrite in their
  own words (D7).
- **AC:** the draft exists; nothing is posted anywhere.
- **Stop if:** —

### P0-18 — Run evidence: in-run thermal, settle wait and timings

**Feature:** F03, F07 · **Wave:** P0 · **Est:** 3 h · **Deps:** P0-05, P0-06, P0-07

- **Owns:** `packages/bench/**`; `packages/host-probe/src/hardware/**`; contracts `validity.ts`, `bench-record.ts`.
- **Reads:** ADR 0002 §2; data-contracts §3.3, §3.4.
- **Build:**
  - Before each workload: probe the host again (power, thermal, swap) instead of reusing the
    report taken at the start of the run, and wait for the 1-minute load to fall under
    `maxLoadPerCore` (poll every 5 s, give up after 180 s; defaults until X1 confirms them),
    so that the load of the previous workload is not counted as background load. Record the
    wait as `validity.preflight.settleMs`.
  - During the run: read the thermal state about once a second (`pmset -g therm`, an argv
    spawn inside `host-probe`). Any state other than `nominal` → `INVALID` with the reason
    `thermal in run: <state>`. Record `validity.inRun: { thermalWorst, thermalSamples }`.
    The load during the run is not judged: it is the engine's own.
  - `timing: { engineStartMs, workloadMs }` in the record: spawn to the first healthy
    response, and first request sent to last response complete (warm-up included), both on
    the runner's monotonic clock.
  - No committed rows exist yet, so the new fields are required in v0, not optional.
- **AC:**
  1. A thermal fake that returns `warning-1` once during a run yields
     `INVALID: thermal in run: warning-1`; an all-`nominal` run stays valid.
  2. With a load fake that falls under the limit after two polls the workload starts and
     `settleMs` is recorded; a load that never falls yields `INVALID: background load` after
     the limit. Both use an injected clock, with no real waiting.
  3. Two workloads in one run carry their own pre-flight host values (the injected probe
     returns different swap on its second call).
  4. With an injected clock, `timing.engineStartMs` and `timing.workloadMs` equal the clock
     differences around the launch and the workload.
- **Stop if:** a contract file other than `validity.ts` and `bench-record.ts` has to change.

### P0-19 — `bench --dry-run`

**Feature:** F03 · **Wave:** P0 · **Est:** 2 h · **Deps:** P0-18

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** ADR 0002 §2, §4; overview §2.1.
- **Build:** `memfit bench … --dry-run` takes the same flags as a real run. It holds no
  `bench.lock`, starts no engine and no ballast, evicts nothing and writes no record. It
  prints:
  - the pre-flight verdict with every reason, from the same `checkPreflight` a real run uses;
  - the workloads that would run and the ones `--ctx` skips, each with its cache state and
    the expanded engine argv;
  - for `--enforced`: the ballast size (RAM − N − baseline) and the wire-limit check;
  - whether the recipe's binary, `vmtouch` and `llama-server` are found, with versions;
  - a time estimate per workload from `timing` of the newest matching record in `--out`
    (same recipe, model and workload), or `unknown`.

  `--json` prints the same as one JSON object. Exit 0 when a real run would start valid,
  2 otherwise.
- **AC:**
  1. On a host fake with swap in use, `--dry-run` exits 2 and prints `swap in use at start`;
     the engine, ballast and eviction fakes record zero calls and no file is written.
  2. With `--enforced 8` on a 24 GiB host fake, the printed ballast size equals
     `ballastBytes()` for the same inputs.
  3. The text output is snapshot-tested and the `--json` output validates against a schema
     in the package.
- **Stop if:** the dry run would need its own copy of a phase's logic (export the pure
  function from the phase instead).

### P0-20 — `bench --matrix`

**Feature:** F02, F03 · **Wave:** P0 · **Est:** 8 h · **Deps:** P0-19

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** ADR 0002 §2, §6; joint-session CP10 (K1); improvement I-6.
- **Build:**
  - Two single-run flags: `--cap-mib <MiB>` sets the engine's memory knob (`${capMib}`)
    apart from the `--enforced` cap (default: the cap, as today), and `--workload <name>`
    (repeatable) runs chosen workloads only.
  - `memfit bench --matrix <file.json>`: a strict JSON list of cells. A cell is a set of
    single-run flags (`recipe`, `model`, `ctx`, `reps`, `cache`, `enforcedGb`, `capMib`,
    `workloads`, `parity`); the file also holds `out` and optional `aa` and `canary`
    settings. The schema lives in the bench package; it is not a persisted contract.
  - One `bench.lock` for the whole matrix. Cells run one at a time, in file order. Each
    record carries the equivalent single-run `command`, so any cell can be repeated by hand.
  - Resume: a cell is skipped when `out` already holds a valid record with the same cell key
    (canonical hash of the cell, the model sha256 and the engine version). `--redo-invalid`
    runs the cells whose only records are `INVALID` once more, at the end.
  - Session calibration through the existing `calibratedValidityPhase`: with `aa`, the first
    cell runs twice and `aaCalibration` is applied; with `canary` (a recipe and a reference
    record), `canaryCheck` runs first. A failed calibration marks the records of the session
    `INVALID`; they are still written.
  - Keeps the Mac awake with `/usr/bin/caffeinate -i -w <pid>`. `--matrix --dry-run` prints
    the P0-19 plan for every cell and the total estimate.
  - A cell that throws (the engine does not start, the recipe is invalid) is logged to
    `<out>/matrix-log.jsonl` and the matrix continues. SIGINT tears down the engine and the
    ballast and stops; the next invocation resumes.
  - One summary line per cell at the end. Exit 0 when every cell has a valid record,
    1 otherwise.
- **AC:**
  1. A three-cell matrix against FakeEngine writes its records in file order under one lock;
     a second invocation runs nothing.
  2. Interrupting the run during cell 2 and starting it again runs cells 2 and 3 only and
     leaves no engine or ballast process (fixture process, as in P0-06).
  3. With `aa` set and an engine fake whose second run is 20 % slower, every record of the
     session is `INVALID: A/A spread`.
  4. `--cap-mib 4096 --enforced 8` expands `${capMib}` to 4096 while the ballast is sized
     for 8 GB.
  5. An unknown key, or a cell without `recipe`, fails before anything starts, with exit 2.
- **Stop if:** the matrix would need a new command in `registry.ts` (it stays a `bench` flag).

### P0-21 — `bench --report` and `bench --compare`

**Feature:** F07 · **Wave:** P0 · **Est:** 4 h · **Deps:** P0-20

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** data-contracts §3.3, §3.4, §4; joint-session CP10 (K1).
- **Build:**
  - `memfit bench --report <dir-or-files…>`: reads records, recomputes `id` and `hash`, and
    prints one Markdown table: record id (first 12 hex characters), recipe and version,
    quant, workload, context, cache state, enforcement, median / minimum / spread, CP6 peak,
    engine start time, labels. `INVALID` records go into a second table with their reasons
    and are never mixed in. Stable sort order; pure; `--json` for the same data.
  - `--k1` adds the K1 table from the joint session (decode median and minimum at 8K, decode
    at 32K, cold prefill on 12k, CP6 peak against the cap) with pass / fail per recipe, each
    cell citing its record id.
  - `memfit bench --compare <a> <b>`: two records or two directories. Pairs records by
    recipe, model sha256, workload, context, cache state and enforcement, with the same
    comparability check as the A/A helper; prints the delta in percent per pair and whether
    it is inside `--tolerance <pct>` (default 10, the K1 day-to-day bound). Exit 0 when
    every pair is inside the tolerance, 1 otherwise.
- **AC:**
  1. A tampered record (hash mismatch) is refused with a clear message.
  2. The report over a fixture set is byte-identical across runs and independent of the
     order of the input files.
  3. `--compare` on fixtures 8 % apart passes at the default tolerance and fails at
     `--tolerance 5`.
  4. The K1 table marks a fixture with a 13.0 tok/s minimum at 8K as failed and cites its id.
- **Stop if:** the report needs a field the record does not carry (a contract change: report it).

### W0-02 — Owner acceptance: ADRs, name, licence

**Feature:** — · **Wave:** W0 · **Est:** 1 h · **Deps:** — · owner decision

- **Owns:** ADR status lines; repo-wide rename if D3 ≠ `memfit`; `LICENSE`.
- **Reads:** all ADRs; synthesis D1–D8.
- **Build:** set each ADR to Accepted / Amended; if renamed, rename scope, binary, paths and
  docs in one commit.
- **AC:** no ADR remains Proposed; `pnpm gate` green after a rename.
- **Stop if:** an ADR is rejected: the dependent stories wait for a new ADR.

### W0-01a — Contracts v1 freeze, part 1

**Feature:** F12, F14, F16 · **Wave:** W0 · **Est:** 2 h · **Deps:** W0-02, W0-03, P0-33

Owner decision 2026-12-23: the contracts that no measurement can change are frozen before
K1, so the stories that use only them (W1-04, W1-07, W1-08, W1-09, W1-12) can start. The
bench record and every contract inside it wait for K1 (W0-01b).

- **Owns:** `packages/contracts/src/{gguf,net,catalogue,index}.ts`;
  `packages/contracts/scripts/**`; `packages/contracts/test/**`;
  `docs/architecture/data-contracts.md` (§1, §2 and the sections of these three contracts).
- **Reads:** data-contracts (all); ADR 0007 §5; overview §3 rule 3 and §8; mvp-features F12,
  F14, F16; the stories W1-04, W1-07 and W1-08; the public GGUF format specification.
- **Build:** v1 of `GgufSummary` and `MemoryBreakdown` (`gguf.ts`), `NetCall` (`net.ts`) and
  `CatalogueEntry` (`catalogue.ts`): `.strict()` for committed data, schema ids ending in
  `/1`, a valid and an invalid fixture per contract, their shapes written into
  data-contracts.md, and the JSON Schema export for the frozen contracts only. No other
  contract file changes.
- **AC:**
  1. Each of the three contracts has a valid and an invalid fixture test.
  2. `pnpm -C packages/contracts build` writes a JSON Schema for each frozen contract and
     none for the others.
  3. data-contracts.md marks the three contracts as frozen at v1 and every other contract
     as still v0.
  4. Every v0 contract file and every `bench` test is unchanged.
- **Stop if:** a shape depends on a measured value or on the bench record: leave that
  contract to W0-01b and report it.

### W0-01c — Contracts v1 freeze, gateway only

**Feature:** F19 · **Wave:** W0 · **Est:** 1 h · **Deps:** W0-01a

Owner decision 2026-12-26: of the contracts left to W0-01b, those that K1 cannot change may
be frozen before it. Only `GatewayConfig` qualifies: it rests on ADR 0004 alone. The others
stay in W0-01b:

- `engine.ts` names the MoE cache flags that K1 measures, and W1-02 also needs `stats.ts`;
- `stats.ts`, `host-report.ts` and every other v0 contract are part of the bench record;
- `plan.ts` cites bench records;
- `connect.ts` serves W2-04, which waits for K2.

- **Owns:** `packages/contracts/src/gateway.ts`; `packages/contracts/scripts/**`;
  `packages/contracts/test/**`; `docs/architecture/data-contracts.md` (§1, §2, new §3.11).
- **Reads:** data-contracts §1–§2; ADR 0004; W0-01a as the template; the story W1-06.
- **Build:** v1 of `GatewayConfig`: port, origin allow-list and the three caps of ADR 0004.
  The bind address is not a field, and the config cannot hold the token.
- **AC:**
  1. `GatewayConfig` has a valid and an invalid fixture test.
  2. A bind address, a token, a wildcard origin and the `null` origin are each rejected.
  3. The build writes its JSON Schema, and none for a contract still at v0.
  4. data-contracts.md marks it as frozen at v1; every v0 contract file is unchanged.
- **Stop if:** the shape needs a decision that ADR 0004 does not make.

### W0-01b — Contracts v1 freeze, part 2

**Feature:** all · **Wave:** W0 · **Est:** 3 h · **Deps:** P0-15, W0-01c

- **Owns:** `packages/contracts/**`; hot files only if a dependency is missing.
- **Reads:** data-contracts (all); engine-contract §2–§5; the Phase 0 reports; ADR 0003 as
  amended by W0-03.
- **Build:** v1 of every remaining contract (the v0 ones plus `plan`, `engine`, `stats`,
  `connect`), `.strict()` for committed data, JSON Schema export, fixtures per
  contract, a v0 → v1 reader for `phase0` rows. `BenchRecord` v1 also gets the optional
  `reproduces` field: the id of the row a `community` record reproduces (W1-15). A change
  to a contract frozen in W0-01a or W0-01c follows data-contracts §1.
- **AC:**
  1. Every contract has a valid and an invalid fixture test.
  2. All `phase0` rows parse through the v0 → v1 reader and keep their label.
  3. data-contracts.md marks v1 as frozen.
- **Stop if:** K1 demands a contract change that conflicts with an ADR.

### W0-03 — ADR 0003 amendment: one model per plan

**Feature:** F13 · **Wave:** W0 · **Est:** 1 h · **Deps:** — · owner decision of 2026-12-08

- **Owns:** `docs/architecture/adr/0003-neutral-ranking-rule.md`; `docs/architecture/data-contracts.md` §3.6.
- **Reads:** ADR 0003; data-contracts §3.6; synthesis S-6; joint-session CP7.
- **Build:** amend ADR 0003 so that `plan/1` ranks the rows of **one model file**. The rule
  orders by decode speed first, so across models, or across quants of one model, it would
  always prefer the smallest file; quality is not measured before K2.
  - Eligible rows also need the sha256 of the requested model file.
  - `plan --mem N` needs `--model <id>`. Without it `plan` exits 2, lists the catalogue ids
    that have eligible rows for the budget, and says that ranking across models waits for a
    quality measure (`plan/2`, W2-06).
  - `BudgetPlan.input.modelId` becomes required in data-contracts §3.6.
  - The rule version stays `plan/1`: nothing has shipped.
- **AC:**
  1. The ADR states the one-model scope, the behaviour without `--model` and why.
  2. Its status line reads `Accepted (2026-11-29, W0-02); amended <date> (W0-03, owner
     decision 2026-12-08)`.
  3. "Revisit when" points at W2-06.
- **Stop if:** the amendment would change the ranking order itself (a new owner decision).

### W1-01 — Bench migration to contracts v1

**Feature:** F02–F07 · **Wave:** W1 · **Est:** 4 h · **Deps:** W0-01b

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** data-contracts v1.
- **Build:** emit v1 records; drop the `phase0` label for new rows.
- **AC:** bench on FakeEngine emits a v1 record that `check-results` accepts.
- **Stop if:** —

### W1-02 — `engine-llama` and FakeEngine lifecycle

**Feature:** F18 · **Wave:** W1 · **Est:** 10 h · **Deps:** W0-01b

- **Owns:** `packages/engine-llama/**`; `packages/engine-fake/**`.
- **Reads:** [engine-contract.md](../architecture/engine-contract.md); ADR 0004, 0006.
- **Build:** probe (version, build, flags from `--help`, features) with a 5 s timeout and range
  refusal (exit 2, `--engine-unsupported`); pure `toArgv(LaunchSpec)`; scrubbed env; events;
  exit classes; stats. FakeEngine gains `/metrics`, `/slots`, signal handling and fault
  scripts (crash, hang, slow start, jetsam-like SIGKILL, upstream 500).
- **AC:**
  1. Each exit class is produced by a FakeEngine fault script and classified correctly.
  2. `toArgv` is snapshot-tested for every capability combination.
  3. A recorded `llama-server --help` fixture outside the range is refused with exit 2.
- **Stop if:** UNIX-socket support cannot be detected from `--help` (record it; loopback +
  `--api-key` fallback stays).

### W1-03 — `doctor`

**Feature:** F08 · **Wave:** W1 · **Est:** 3 h · **Deps:** W0-01b

- **Owns:** `packages/host-probe/src/{engines,doctor}/**`, `packages/host-probe/src/index.ts`; `apps/cli/src/commands/doctor.ts`.
- **Reads:** mvp-features F08.
- **Build:** installed engines and versions (from recipes' probes), data locations and modes,
  configured bind address and auth state; human and `--json` output.
- **AC:** `doctor --json` validates against `HostReport` v1; wrong directory modes are flagged.
- **Stop if:** —

### W1-04 — `gguf-meta` reader

**Feature:** F12 · **Wave:** W1 · **Est:** 6 h · **Deps:** W0-01a

- **Owns:** `packages/gguf-meta/**`.
- **Reads:** data-contracts (gguf); the GGUF format spec (public).
- **Build:** bounds-checked header and tensor-index reader with size limits; architecture,
  experts, layers; memory breakdown (weights / KV / compute) per context.
- **AC:**
  1. Truncated, oversized-count and wrong-magic files are rejected without throwing raw
     errors.
  2. `fast-check` fuzzing of the header parser runs 10 000 cases without a crash.
  3. A synthetic MoE fixture yields the expected breakdown.
- **Stop if:** —

### W1-05 — `plan --mem N`

**Feature:** F13 · **Wave:** W1 · **Est:** 10 h · **Deps:** W1-04, W1-10

- **Owns:** `packages/planner/**`; `apps/cli/src/commands/plan.ts`.
- **Reads:** [ADR 0003](../architecture/adr/0003-neutral-ranking-rule.md); data-contracts (plan).
- **Build:** the `plan/1` rule exactly as ADR 0003; outcomes measured / interpolated / no data;
  printed command per engine; exit 2 on no data.
- **AC:**
  1. Snapshot tests over fixture rows for each outcome.
  2. Interpolation never leaves the measured range.
  3. An engine `run` cannot supervise can win and is printed with its own command.
- **Stop if:** the rule seems to need a change (that is an ADR, not a code edit).

### W1-06 — Gateway

**Feature:** F19 part 1 · **Wave:** W1 · **Est:** 8 h · **Deps:** W0-01c

- **Owns:** `packages/gateway/**`.
- **Reads:** [ADR 0004](../architecture/adr/0004-local-listener-security.md).
- **Build:** `127.0.0.1`-only listener, bearer token (Keychain via `security` CLI, else a
  `0600` file), Host and Origin allow-lists, no CORS by default, streaming proxy to a UNIX
  socket or loopback upstream, size and stream caps; no prompt logging.
- **AC:** the ADR 0004 test list passes (missing / wrong token, foreign Host, foreign Origin,
  rebinding Host, oversized request, socket and directory modes), against FakeEngine.
- **Stop if:** —

### W1-07 — `net` module and privacy baseline

**Feature:** F16 · **Wave:** W1 · **Est:** 3 h · **Deps:** W0-01a

- **Owns:** `packages/net/**`; `docs/privacy.md`.
- **Reads:** overview §3 rule 3, §8.
- **Build:** the only outbound HTTP client: host allow-list, `--offline` fail-closed, a call
  log without prompts; `docs/privacy.md` lists every outbound call.
- **AC:** `--offline` makes every call fail with a clear error; non-allow-listed hosts are
  refused; tests assert both.
- **Stop if:** —

### W1-08 — Catalogue and verified pull

**Feature:** F14 · **Wave:** W1 · **Est:** 8 h · **Deps:** W1-07

- **Owns:** `packages/models/src/{catalogue,pull}/**`, `packages/models/src/index.ts`; `catalogue/models.json`; `apps/cli/src/commands/pull.ts`.
- **Reads:** ADR 0007 §5; data-contracts (catalogue).
- **Build:** catalogue entries (repo, pinned revision, sha256, base-model licence); resumable
  download through `net`, safe paths, sha256 verify, atomic rename; `--allow-unverified`;
  `checkAll()` for the catalogue.
- **AC:** tests with a local HTTP fixture: resume after a cut, sha mismatch rejected, path
  traversal rejected, partial file never visible under the final name.
- **Stop if:** a test would download a real model (never).

### W1-09 — Model store and import

**Feature:** F15 · **Wave:** W1 · **Est:** 6 h · **Deps:** W1-08

- **Owns:** `packages/models/src/{store,import,guard}/**`; `apps/cli/src/commands/{models,import}.ts`.
- **Reads:** mvp-features F15.
- **Build:** `models ls / rm / gc`; `import --from ollama|lmstudio|hf` by link (never copy);
  free-space guard (≥ 10 GiB free, exit 2 otherwise).
- **AC:** imports from fixture directories create links, not copies; the guard refuses with
  exit 2.
- **Stop if:** —

### W1-10 — Results repository and checker

**Feature:** F09 · **Wave:** W1 · **Est:** 6 h · **Deps:** W0-01b

- **Owns:** `packages/results/**`; `results/README.md`.
- **Reads:** data-contracts §3.3, §4.
- **Build:** load, validate and re-hash every row; version pins; label rules (`community`
  until reproduced); `checkAll()` for the gate; a contributor guide in `results/README.md`.
- **AC:** a tampered row (hash mismatch), a missing label, and a bad pin each fail
  `check-results` with a clear message.
- **Stop if:** —

### W1-11 — Results site

**Feature:** F10 · **Wave:** W1 · **Est:** 10 h · **Deps:** W1-10

- **Owns:** `apps/site/**`.
- **Reads:** mvp-features F10; ADR 0002 §7.
- **Build:** static generator (plain TS templates, no framework): filters by Mac class, model
  and cap; a permalink, raw JSON and command per row; label badges; relative headline view
  that excludes non-headline labels.
- **AC:** deterministic output (snapshot); a `rss-proxy` row never appears in a headline.
- **Stop if:** —

### W1-12 — Method and dispute document

**Feature:** F11 · **Wave:** W1 · **Est:** 4 h · **Deps:** W0-01a

- **Owns:** `docs/method.md`.
- **Reads:** ADR 0002, 0003, 0008.
- **Build:** definitions (CP6, cache states, parity modes), vendor-recommended flags, the
  ranking rule, correction by recipe pull request. Written before X1 (W0-01a): every value
  that X1 calibrates is marked provisional and names the story that settles it.
- **AC:** every term used on the site is defined; the dispute process is a numbered list.
- **Stop if:** —

### W1-13 — Nightly engine compatibility job

**Feature:** ADR 0005 §3 · **Wave:** W1 · **Est:** 3 h · **Deps:** W1-02

- **Owns:** `scripts/nightly-compat.mjs` (body); `packages/engine-llama/test/contract/**`.
- **Reads:** engine-contract; ADR 0005.
- **Build:** install brew `llama.cpp` on the runner, generate a tiny GGUF in the test, run the
  contract test on CPU, fail loudly on a flag or API change. Opt-in locally via
  `MEMFIT_REAL_ENGINE=1`.
- **AC:** the script exits non-zero when a recorded flag disappears (simulated in a test).
- **Stop if:** —

### W1-14 — `bench --smoke`: recipe self-test

**Feature:** F06 · **Wave:** W1 · **Est:** 3 h · **Deps:** W1-01

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** ADR 0008; data-contracts §3.2.
- **Build:** `memfit bench --recipe <file> --model <file> --smoke` checks one recipe end to
  end, so an engine author can test a recipe without reading our code. It prints a numbered
  checklist with pass / fail and the reason:
  1. the schema is valid and no argv element holds shell syntax;
  2. the version probe runs and the version is inside `versions`;
  3. the engine starts and reaches the health status inside the timeout;
  4. one short streamed chat completion returns tokens over `api.basePath`, with logprobs
     when the recipe declares them;
  5. the metrics path answers when the recipe declares one;
  6. the engine stops cleanly and leaves no process.

  It takes `bench.lock` (an engine is started), takes no memory samples and writes no
  record. `--json` prints the checklist as JSON. Exit 0 only when every check passes.
- **AC:**
  1. Against the FakeEngine fixture recipe every check passes.
  2. A recipe that declares `logprobs: true` against a fake without logprobs fails check 4
     only and exits 1.
  3. A recipe with a wrong health path fails check 3 after a short test timeout and leaves
     no process.
- **Stop if:** a check would need an engine-specific API.

### W1-15 — `bench --reproduce <row>`

**Feature:** F09 · **Wave:** W1 · **Est:** 6 h · **Deps:** W1-10, W1-14

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** data-contracts §3.3, §4; ADR 0002 §7; `results/README.md` (W1-10); joint-session
  CP10 (K3).
- **Build:** `memfit bench --reproduce <row.json> --model <file> [--recipe <file>]` repeats a
  published row on the user's Mac:
  - validates the row (schema, `id`, `hash`);
  - refuses with exit 2 and the reason when the sha256 of the model file differs from the
    row's, or when the engine version is outside the recipe's range; warns, and records it,
    when the Mac class or the engine version differs from the row's;
  - runs exactly the row's workload, context, repetitions, cache state, enforcement and
    engine knob, taken from the row and never from the user's flags;
  - prints published against reproduced: median, spread, CP6 peak, the delta in percent,
    and whether it is inside the ±10 % bound;
  - writes the new record with the label `community` and `reproduces: <row id>` into
    `--out` (default `results/rows/<mac-class>/`), ready for a pull request; an `INVALID`
    run is written too, with its reasons;
  - prints the pull-request steps from `results/README.md`. No network call.
- **AC:**
  1. Against FakeEngine, reproducing a fixture row writes a `community` record with
     `reproduces` set that passes `check-results`.
  2. A model file with another sha256 is refused with exit 2 and nothing is started.
  3. `--reproduce` together with a flag that would change the measurement (`--ctx`,
     `--reps`, `--cache`, `--enforced`, `--cap-mib`, `--workload`) is a usage error.
  4. A reproduction 20 % slower prints the delta, marks it outside the bound and still
     writes the record.
- **Stop if:** reproducing would need a download (print the `pull` command instead; `bench`
  never uses the network).

### W1-16 — Site: memory chart, wanted rows and version trend

**Feature:** F10 · **Wave:** W1 · **Est:** 4 h · **Deps:** W1-08, W1-11

- **Owns:** `apps/site/**`.
- **Reads:** mvp-features F10; ADR 0002 §1, §7; improvement §6 (risks).
- **Build:**
  - Row page: an inline SVG chart of the record's memory series over time: footprint,
    resident model pages and their sum (CP6), the cap line when the row is enforced, and the
    peak marked. Built at generation time by plain TS, at most 600 points, readable without
    any client script.
  - "Wanted rows" page: every Mac class × catalogue model × cap × recipe that has no valid
    row other than `phase0`, with the exact `memfit bench` command that would produce it.
    The caps are the ones that occur in committed rows. Cells covered only by `community`
    rows are listed as "needs a second reproduction".
  - Trend view: for each recipe, model, workload, cap and Mac class with rows from at least
    two engine versions, a table and a small SVG line of the median by engine version, each
    point linked to its row.
  - All three are pure functions of `results/rows/**` and `catalogue/models.json`,
    deterministic and snapshot-tested. Rows with non-headline labels are drawn with their
    badge.
- **AC:**
  1. The chart of a fixture series is snapshot-tested and its peak marker sits on the
     sample that defines `peakCp6Bytes`.
  2. A fixture set with one missing cell lists exactly that cell, with its command.
  3. Two fixture rows of one recipe at different versions appear in the trend view in
     version order; a series with one version does not appear.
- **Stop if:** a chart would need a runtime dependency or a client-side library.

### W2-01 — Homebrew tap and release pipeline

**Feature:** F17 · **Wave:** W2 · **Est:** 8 h · **Deps:** W1-01, W1-03, W1-05, W1-08, W1-09, W1-15

- **Owns:** `packaging/homebrew/**`; `README.md`; `SECURITY.md`; `CHANGELOG.md`.
- **Reads:** [ADR 0005](../architecture/adr/0005-distribution.md).
- **Build:** formula template (`depends_on "node"`, `"llama.cpp"`, recommended `vmtouch`),
  `release.mjs` (bundle, sha256, release notes, tap bump PR body), install docs in README,
  `SECURITY.md` with the 72 h rule.
- **AC:** `brew install --build-from-source` of the generated formula against a local tap
  works on the owner's Mac (owner check); `release.mjs --dry-run` is tested.
- **Stop if:** a release would need a token in the repo (secrets live in GitHub Secrets only).

### W2-02 — Launch measurements and results page go-live

**Feature:** launch gate · **Wave:** W2 · **Est:** 4 h · **Deps:** W2-01, W1-11, W1-12, W1-16 · owner-led

- **Owns:** `results/rows/**` (launch rows); `docs/results/launch.md`.
- **Reads:** joint-session launch gate.
- **Build:** ≥ 3 engines under the same cap, spread < 5 %; enable Pages.
- **AC:** launch rows pass `check-results`; the page shows them; the owner approves.
- **Stop if:** any post or announcement: load `launch-marketing`; nothing is published without
  the owner's yes.

### P0-11 — K2 evaluation harness

**Feature:** X4 · **Wave:** post-launch · **Est:** 8 h · **Deps:** P0-04

- **Owns:** `research/k2-eval/src/**`.
- **Reads:** joint-session K2; mvp-features §3 X4.
- **Build:** arms A / B / C, paired runs, pass / fail per task, tool-call slice, McNemar test,
  wall-clock ratio; runs against FakeEngine in tests.
- **AC:** McNemar on a fixture table matches a hand-computed p-value.
- **Stop if:** —

### P0-12 — K2 task set

**Feature:** X4 · **Wave:** post-launch · **Est:** 10 h · **Deps:** P0-01

- **Owns:** `research/k2-eval/tasks/**`.
- **Reads:** joint-session K2.
- **Build:** ~100 own TS / Node tasks, each with a prompt, a hidden test and a time limit;
  written from scratch, no copied benchmark content.
- **AC:** every task's reference solution passes its test; a broken solution fails it.
- **Stop if:** —

### P0-13 — X4 K2 run

**Feature:** X4 · **Wave:** post-launch · **Est:** 6 h + 30–40 machine h · **Deps:** P0-09, P0-11, P0-12 · owner-run

- **Owns:** `docs/results/phase0/x4-k2.md`.
- **Build:** run the three arms, two disk passes; report the K2 numbers.
- **AC:** A vs B difference, p-value and wall-clock ratio reported with raw data.
- **Stop if:** downloads are not approved (D4).

### P0-17 — K2 decision record

**Feature:** K2 · **Wave:** post-launch · **Est:** 2 h · **Deps:** P0-13

- **Owns:** `docs/decisions/k2.md`.
- **Build:** pass / fail against A ≥ B + 10 points, p < 0.05, wall-clock ≤ 3×; proposed
  decision for the owner.
- **AC:** each criterion cites the report.
- **Stop if:** —

### W2-03 — Supervisor, `run` / `serve`

**Feature:** F19 part 2 · **Wave:** post-launch · **Est:** 10 h · **Deps:** P0-17, W1-02, W1-05, W1-06

- **Owns:** `packages/supervisor/**`; `apps/cli/src/commands/{run,serve}.ts`.
- **Reads:** engine-contract §6; ADR 0004.
- **Build:** start from a plan; engine on a UNIX socket in a 0700 dir (or loopback + api key);
  gateway in front; ≤ 3 restarts in 10 min with 1 / 5 / 30 s backoff; no restart after
  jetsam (re-plan); pressure shrink with slot save / restore; plan-vs-actual report.
- **AC:** each policy branch exercised with FakeEngine fault scripts.
- **Stop if:** K2 failed (the row is removed instead).

### W2-04 — `connect <agent>`

**Feature:** F20 · **Wave:** post-launch · **Est:** 10 h · **Deps:** W2-03

- **Owns:** `packages/connect/**`; `apps/cli/src/commands/connect.ts`.
- **Reads:** mvp-features F20; ADR 0004.
- **Build:** two agent recipes; fixed list of config files; dry-run diff, consent, backup,
  atomic write, token in Keychain or a 0600 file, `connect --undo`; tool-call smoke test.
- **AC:** undo restores the original files byte for byte; no write happens without consent.
- **Stop if:** an agent's config format is undocumented.

### W2-05 — K3 tracking record

**Feature:** K3 · **Wave:** post-launch · **Est:** 1 h · **Deps:** W2-02 · owner data

- **Owns:** `docs/decisions/k3.md`.
- **Build:** maintainers, outside reproductions, stars at day 21; hard stop 2027-01-15.
- **AC:** the record states met / not met per criterion.
- **Stop if:** —

### W2-06 — Quality rows and `plan/2`

**Feature:** F13 · **Wave:** post-launch · **Est:** 6 h · **Deps:** P0-17, W1-05, W1-10 · serial (contract change)

- **Owns:** `docs/architecture/adr/0010-quality-in-plan.md`; `packages/contracts/**`; `packages/planner/**`; `packages/results/**`; `research/k2-eval/src/**`; `results/quality/**`.
- **Reads:** ADR 0003 as amended by W0-03; `docs/decisions/k2.md`; joint-session CP7;
  data-contracts §1.
- **Build:**
  - First, ADR 0010 as Proposed, for the owner: how quality enters the ranking. Starting
    point: one `QualityRecord` per model file from the K2 harness (task-set version, per-task
    outcomes, pass rate, tool-call slice, harness commit). `plan/2` without `--model` ranks
    model files by quality tier, where files whose paired difference is not significant by
    McNemar share a tier, and by the `plan/1` order inside a tier. With `--model` it behaves
    as `plan/1`.
  - After the owner accepts it: the contract (`memfit.quality-record/1` and a minor version
    of `plan`), the checker rule, the K2 harness export, the planner rule with the version
    string `plan/2`, and snapshot tests.
- **AC:**
  1. ADR 0010 is accepted before any code of this story is merged.
  2. Snapshot tests: two model files in different tiers rank by tier even when the lower
     tier decodes faster; two files in one tier rank by `plan/1`.
  3. `check-results` rejects a quality record without a task-set version.
- **Stop if:** the K2 run produced no usable pass rates (record it; `plan` stays `plan/1`),
  or the owner has not accepted ADR 0010 (commit the ADR only).

## Supplemental measurement hardening

See [gap review and feature backlog](measurement-review.md) for evidence, acceptance criteria
and sequencing before collecting decision-grade data. This work is tracked separately from
the estimated release table. Schedule P0-23 through P0-29 in dependency order while X1 awaits a quiet host.
These items share the bench lane and run serially. Each owns the relevant bench code,
fixtures and tests. Additional paths by item:

- P0-23: cache preparation and per-trial timing in the v0 bench record.
- P0-24 and P0-25: recipe launch observation, footprint sampling and the v0 memory contract.
- P0-26: configuration metadata in the v0 bench record, recipe and host probes.
- P0-27: local parity reference handling and the v0 parity contract.
- P0-28: CLI bench exit status and command tests.
- P0-29: calibration and the v0 bench statistics fields.

Keep real-engine calibration and the double-counting check in X1. Use synthetic
fixtures for the implementation checks.

| ID | Item | Status | Depends on |
|---|---|---|---|
| P0-22 | Reject incomplete streams and unsupported token counts | done | P0-04 |
| P0-23 | Independent cold repetitions | done | P0-22, P0-06 |
| P0-24 | Startup and process tree coverage | done | P0-05 |
| P0-25 | Sample quality and missing data | done | P0-24 |
| P0-26 | Configuration identity | done | P0-04 |
| P0-27 | Reference eligibility and history | done | P0-26, P0-07 |
| P0-28 | Strict exit status | done | P0-05 |
| P0-29 | Comparable calibration and uncertainty | done | P0-26, P0-25 |
| P0-30 | Recipe version range check | done | P0-26 |
| P0-31 | Stale lock and orphaned ballast recovery | done | P0-30 |
| P0-32 | Prompt sizing in tokens | done | P0-31 |
| P0-33 | Data contracts document in step with the v0 schemas | done | P0-32 |
| P0-34 | No home path anywhere in a record | done | P0-33 |
| P0-35 | Model directories and linked models | done | P0-34 |
| P0-36 | Residency sampling rate in the record | done | P0-35 |
| P0-37 | Hold the memory cap for another program | done | P0-36 |

### Round 2 (owner decision 2026-12-23)

Four more items while X1 waits for a quiet host. They close what the review of 2026-12-22
still found open in the measurement core. Same rules as round 1: outside the estimated
release table, one at a time in the order of the table above, synthetic fixtures and
FakeEngine only, no real engine and no model file.

### P0-30 — Recipe version range check

**Feature:** F06 · **Wave:** P0 · **Deps:** P0-26

- **Owns:** `packages/recipes/**`; `packages/bench/**`; `packages/engine-fake/**`; contracts
  `recipe.ts`, `bench-record.ts`; `apps/cli/src/commands/bench.ts`.
- **Reads:** ADR 0008; data-contracts §3.2; `packages/recipes/src/{probe,check}.ts`;
  `packages/bench/src/runner/{engine,identity}.ts`.
- **Build:**
  - A recipe's `versions` is either a range or a description. A range is one or more
    comparators separated by spaces, each `>=`, `>`, `<=`, `<` or `=` followed by
    `MAJOR.MINOR.PATCH`. Any text that does not start with a comparator is a description
    (for example a source build named by its pull request).
  - `packages/recipes` compares the probed version with the range and answers `in-range`,
    `out-of-range` or `unchecked`. `unchecked` covers a description, a probe that found no
    version, and a probed version that is not `MAJOR.MINOR.PATCH`.
  - The recipe check in the gate rejects a `versions` value that starts with a comparator
    and does not parse.
  - `bench` stores the answer in the record next to the engine version. `out-of-range` adds
    an INVALID reason that names the probed version and the range; the record is kept.
    `--dry-run` shows the answer and fails its pre-flight on `out-of-range`. The report
    prints it; `--k1` does not accept an `out-of-range` row.
  - No recipe file changes its range here: a new range needs a validation run on the Mac.
- **AC:**
  1. Unit tests cover both bounds, each comparator, a description, a missing probe result
     and a probed version that is not three numbers.
  2. A negative fixture with a malformed range fails the recipe check.
  3. A FakeEngine run whose probed version lies outside the range writes an INVALID record
     with the reason and ends with the exit status for no valid measurements.
  4. `--dry-run` for the same setup exits 2 and names the range.
  5. The record round-trips with the new field and the report shows it.
- **Stop if:** an existing recipe needs a range the grammar cannot express.

### P0-31 — Stale lock and orphaned ballast recovery

**Feature:** F03, F04 · **Wave:** P0 · **Deps:** P0-30

- **Owns:** `packages/bench/src/lock/**`; `packages/bench/src/phases/cache/**`;
  `packages/bench/src/runner/**`; `apps/cli/src/commands/bench.ts` (the exit status of the
  refusal).
- **Reads:** ADR 0002 §5, §6; `packages/bench/src/lock/index.ts`;
  `packages/bench/src/phases/cache/{ballast,registry,tools}.ts`.
- **Build:**
  - Lock: a holder is stale when its PID is gone, when its recorded start is earlier than
    the last boot, or when the live process with that PID started later than the recorded
    start. An unknown process start time keeps the lock live. The takeover guard and the
    warning stay as they are. Boot time and process start time are injectable.
  - Sweep: once the lock is held and before the first pre-flight, find every
    `ballast-*.gguf` in the run directory and every process whose command line names one of
    them. Under the lock no other bench runs, so these are orphans. End the processes
    (SIGTERM, a grace period, then SIGKILL), wait until they are gone, remove the files and
    warn with the count and the bytes freed.
  - A process that cannot be ended stops the run with a refusal that names its PID; its
    file stays. Never signal PID 0 or 1, the bench process itself, or a process whose
    command line does not name a filler in the run directory.
  - `--dry-run` lists orphans and removes nothing.
- **AC:**
  1. Lock tests: a start before the last boot is taken over; a live PID with a later
     process start is taken over; a live PID with a matching start stays busy; an unknown
     start time stays busy.
  2. Sweep tests with fakes: process and file are both removed with a warning; a file
     without a process is removed; a process that refuses to end gives the refusal and
     keeps the file; PID 0 and 1 are never signalled.
  3. A child-process test: a fixture places a stand-in ballast, is ended with SIGKILL, and
     the next run removes both the stand-in process and its file.
  4. The run's own ballast, placed after the sweep, is never touched by it.
- **Stop if:** an orphan can only be found by guessing (no file in the run directory names
  it).

### P0-32 — Prompt sizing in tokens

**Feature:** F02 · **Wave:** P0 · **Deps:** P0-31

- **Owns:** `packages/bench/src/{workloads,client,runner,record}/**`;
  `packages/engine-fake/**`; contracts `bench-record.ts`; `apps/cli/src/commands/bench.ts`.
- **Reads:** measurement-review §P0-22; ADR 0008 §3; `packages/bench/src/workloads/index.ts`;
  `packages/bench/src/runner/{index,identity}.ts`.
- **Build:**
  - A sized workload names a nominal context instead of a word count: `decode-8k` 8192,
    `decode-32k` 32768, `prefill-cold-12k` 12288, `ttft-warm-16k` 16384. Its prompt target
    is the nominal context minus `maxTokens` minus the template reserve. It fits when the
    nominal context is at most `--ctx`. `sustained` keeps its short fixed prompt.
  - Sizing pass: once per engine session and model, before the first pre-flight. Launch the
    engine, send two `max_tokens: 1` requests with different word counts, read
    `usage.prompt_tokens`, fit a line, choose the word count for each selected workload,
    confirm it with one request and correct it until the reported count is at most the
    target and no more than 1 % below it. At most six requests per workload. Stop the
    engine. Only the OpenAI chat route is used.
  - Every measured request must report a prompt count that is at most the target and no
    more than 2 % below it. A request outside that band is rejected like an incomplete
    stream.
  - No usable count in the sizing pass: fall back to one word per token and add the INVALID
    reason `prompt size unverified`.
  - The record stores the nominal context, the target and the smallest and largest reported
    prompt count. The method version becomes `bench/3` and the comparison key includes the
    target.
  - A matrix reuses the sizes for cells with the same recipe, executable and model digests.
  - A cold repetition still evicts and verifies residency after the sizing pass; no request
    runs between the eviction and the measured cold request.
  - FakeEngine gets options for tokens per word, template tokens and an irregular
    tokenizer, so tests cover a tokenizer that is not one token per word.
  - `--dry-run` counts the sizing pass in its time estimate.
- **AC:**
  1. With FakeEngine at 1.3 tokens per word and 21 template tokens, every measured request
     of `decode-8k` reports a prompt count inside the band, and `decode-8k` runs at
     `--ctx 8192`.
  2. With the irregular tokenizer the sizing pass converges within the request limit, or
     the record is INVALID with a reason.
  3. Without usage the fallback applies, the record is INVALID with `prompt size
     unverified`, and the run ends with the exit status for no valid measurements.
  4. The record round-trips with the new fields; a comparison across different targets is
     refused in strict mode.
  5. For a cold workload a test proves the order: sizing pass, eviction, residency check,
     measured request.
  6. The existing FakeEngine timing tests keep their medians within their current
     tolerance.
- **Stop if:** sizing needs an endpoint outside the OpenAI chat API (ADR 0008 §3).

### P0-33 — Data contracts document in step with the v0 schemas

**Feature:** F07 · **Wave:** P0 · **Deps:** P0-32

- **Owns:** `docs/architecture/data-contracts.md`; `packages/contracts/test/docs.test.ts`.
- **Reads:** `packages/contracts/src/{bench-record,memory,validity,cache-state,parity,recipe}.ts`;
  `packages/contracts/src/canonical.ts`; `packages/bench/src/record/index.ts`.
- **Build:**
  - Rewrite the shapes in §3 from the six persisted v0 schemas, including the fields added
    by P0-18 to P0-32 (configuration and execution identity, timing, latency, sample
    quality, in-run evidence, the version check and the prompt counts).
  - State the `id` and `hash` rule in §4 exactly as the code computes it, naming every
    excluded field.
  - Where the document and the code disagree on a rule, describe what the code does and
    list the difference under a short heading "Open for W0-01b".
  - A test walks every key of the six schemas, nested objects included, and fails when the
    document does not mention one.
- **AC:**
  1. The test passes on the rewritten document and fails for a synthetic schema with a key
     the document does not mention.
  2. §4 matches `canonical.ts` and the record builder.
  3. Nothing outside §3, §4 and the new heading changes.
- **Stop if:** a disagreement cannot be described without choosing a side: report it.

### Round 3 (2026-12-24)

Items found while preparing X1 and K1. Same rules as round 2.

### P0-34 — No home path anywhere in a record

**Feature:** F07 · **Wave:** P0 · **Deps:** P0-33

- **Owns:** `packages/bench/src/{record,runner}/**`; `docs/privacy.md` §6.
- **Reads:** `packages/contracts/src/{host-report,bench-record}.ts`; `docs/privacy.md`.
- **Build:**
  - Every string of a record is written with `~` in place of the home directory: also
    `host.tools`, `host.engines[].path` and the validity reasons, not only the command and
    the engine's arguments. This happens when the record is built. Code that starts a tool
    keeps the absolute path.
  - Only the whole directory name counts: with the home `/Users/a`, `/Users/ab/x` stays.
  - `docs/privacy.md` drops the caveat about `host.tools`.
- **AC:**
  1. A FakeEngine run whose `vmtouch`, `llama-server` and engine paths lie under the home
     directory writes a record file that does not contain that directory.
  2. The cache phase of the same run receives the absolute path of `vmtouch`.
  3. A directory whose name only starts with the home path is not changed.
- **Stop if:** a consumer reads a tool path back from a record.

### P0-35 — Model directories and linked models

**Feature:** F02, F04 · **Wave:** P0 · **Deps:** P0-34

- **Owns:** `packages/bench/src/{record,runner}/**`; `packages/bench/src/phases/cache/**`;
  `packages/footprint/{src,test}/**`; `docs/method.md`; `docs/architecture/data-contracts.md`.
- **Reads:** `recipes/colibri-metal.json`; `packages/models/src/import/import.ts`;
  `vmtouch` options `-f` and `-m`.
- **Build:**
  - `--model` accepts a directory, which some engines load instead of one file. Its size is
    the sum of its files. Its `sha256` is the digest of the sorted list of relative path,
    size and SHA-256 of every file. Names that start with a dot are left out: Finder and
    engines keep their own state there. An empty directory, a link cycle and anything that
    is neither a file nor a directory are refused.
  - The digest of a single file does not change.
  - Every `vmtouch` call on the model follows symbolic links (`-f`). Without it a model
    linked by `memfit import` reports 0 of 0 pages, so no `cold` or `reference` run on it
    could be verified.
  - `--dry-run` applies the same rules to the model.
- **AC:**
  1. The digest of a directory does not depend on its location or on dot files, and changes
     when a file is renamed, moved or edited.
  2. An empty directory and a link cycle are refused with a message that names the path.
  3. A FakeEngine run on a model directory writes a valid record shape with the directory
     name, total size and digest; `--dry-run` accepts it.
  4. The residency calls of the cache phase and of the sampler pass `-f`. Where `vmtouch`
     is installed, a test measures a linked file and a directory with the real tool.
- **Stop if:** an engine needs a model value that is neither a file nor a directory.

### P0-36 — Residency sampling rate in the record

**Feature:** F01 · **Wave:** P0 · **Deps:** P0-35

`hz` and `maxGapMs` describe the footprint samples only. Every footprint sample takes the
latest earlier `vmtouch` value, so a slow `vmtouch` goes unnoticed: one pass over a sparse
22 GiB file took about 0.4 s, which gives 2 to 3 readings per second next to an `hz` of 10.

- **Owns:** `packages/contracts/src/memory.ts`; `packages/footprint/{src,test}/**`;
  `packages/bench/src/{record,runner}/**`; `docs/method.md`;
  `docs/architecture/data-contracts.md`.
- **Reads:** `docs/architecture/adr/0002-memory-metric.md`; `packages/contracts/test/docs.test.ts`.
- **Build:**
  - `quality` gains `residentHz`, the rate of successful residency readings, and
    `residentMaxGapMs`, the longest time without one, run start and end included. Both are
    left out when there was no reading, and in older records.
  - A record made of several launches keeps the lowest rate and the longest gap. If one
    launch has no value, the record has none.
  - The report shows both. The K1 memory verdict also needs `residentMaxGapMs` of at most
    200, the limit that already holds for the footprint samples.
- **AC:**
  1. A sampler run with a `vmtouch` that takes 400 ms records about 2.5 readings per second
     and a gap of at least 400 ms, while `hz` and `maxGapMs` stay at the footprint values.
  2. A failed reading lengthens the gap; a run without any reading has neither field.
  3. A record of several cold launches has the lowest rate and the longest gap.
  4. `report --k1` fails the memory check when the gap is above 200 ms or missing, and the
     table shows both values.
- **Out of scope:** a cheaper way to read the residency of a large file. It depends on what
  X1 measures with the real model.
- **Stop if:** the fields need a change in a frozen contract.

### P0-37 — Hold the memory cap for another program

**Feature:** F04, X4 · **Wave:** P0 · **Deps:** P0-36

Only `bench --enforced N` can place the ballast, and it starts the engine itself. K2 (P0-13)
asks an engine that the caller started, and its `--budget` is only a label, so an "8 GB" arm
would run with all the memory of the Mac.

- **Owns:** `packages/bench/src/hold/**`; `packages/bench/src/index.ts`;
  `packages/bench/src/phases/cache/**`; `apps/cli/src/commands/{hold,bench}.ts`;
  `apps/cli/src/commands/hold.test.ts`; `apps/cli/test/cli.test.ts`; the header comment of
  `research/k2-eval/src/cli.ts`; `docs/method.md`; `docs/privacy.md`. One-time exception for
  the hot file `apps/cli/src/registry.ts` (owner, 2026-12-25): one import and one entry.
- **Reads:** `docs/architecture/adr/0002-memory-metric.md`; `packages/bench/src/{lock,runner}/**`.
- **Build:** `memfit hold --enforced <GB> [--wait]`:
  - Takes `bench.lock`, sweeps orphaned ballast, places the ballast with the code `bench`
    uses, says that the engine can be started now, and holds until Ctrl-C, SIGTERM or SIGHUP.
    Then it stops the ballast, removes the filler and only after that frees the lock.
  - Refuses instead of going on when the cap is not enforced, when the ballast is not
    verified as wired, or when no more than the cap is free already.
  - Checks the ballast while it holds. If its process ends or the wired memory drops, it says
    that measurements since the last good check do not count, and exits 1.
- **AC:**
  1. With the ballast in place the command reports it, keeps the lock, and on an interrupt
     releases the ballast before the lock and exits 0.
  2. Unenforced, not verified and nothing to hold each exit 1 with the reason, and leave no
     ballast and no lock.
  3. A ballast that is lost while held exits 1 and names the time of the last good check.
  4. A busy lock or an orphan that cannot be ended exits 2; a wrong flag exits 2 with the usage.
  5. A real process that holds a tiny ballast (FakeEngine) leaves no child, no filler and no
     lock after SIGINT and after SIGHUP.
- **Out of scope:** starting the engine; a real ballast or model run; the K2 run itself.
- **Stop if:** the hold needs root or a change in a frozen contract.

## Round 4: parallel lanes before K1 (2026-12-26)

Rounds 1 to 3 ran as one chain, because every item wrote `packages/bench`. Round 4 is cut so
that several sessions can build at the same time while X1 waits for a quiet Mac. Two opening
stories move the shared code apart; after them each lane owns its own files, and a story is
free as soon as the stories it depends on are done. The items come from the feature review of
2026-12-26. Rows marked † close a finding that can put a wrong number into a valid row or
lose a result: take them first.

### Rules

- Outside the estimated release table, like rounds 1 to 3.
- FakeEngine, fakes and fixtures only: no real engine, no model file, no download. What needs
  the Mac is collected in P0-71 for the owner.
- At most four sessions at once (ADR 0009 §2). Start each with its ID,
  `%-start-on-roadmap <ID>`. Without an ID the script takes the first free row of the whole
  roadmap, and that is P0-08, the owner's calibration.
- No measurement on the Mac while round 4 sessions run, and no round 4 session while a
  measurement runs.
- A story writes inside the paths of its lane (table below), narrowed by its own **Owns**. It
  may read another lane's package through its exports and never edits it.
- A lane owns one or two v0 contract files and the matching part of `data-contracts.md`.
  Every new contract field is optional, so records written before still validate. The frozen
  contracts (`gguf`, `net`, `catalogue`, `gateway`) do not change.
- Hot files (§3) are edited by P0-38 only.
- FakeEngine gets its new modes in P0-39. Afterwards lane A owns the package. A story of
  another lane that needs a mode P0-39 did not add stops and reports.
- `docs/method.md` is written by P0-69 and then by P0-70, by no other story. The method
  version stays `bench/3` until P0-70.
- P0-44 and P0-53 wait for the owner. One that is unblocked runs before P0-70 starts or after
  P0-70 is done.

### Lanes

| Lane | Paths | v0 contract file · part of `data-contracts.md` |
|---|---|---|
| A Requests | `packages/bench/src/{client,workloads}/**`; `packages/engine-fake/**` (after P0-39) | `workload.ts` · §3.12 |
| B Host | `packages/host-probe/src/{hardware,memory}/**`; `packages/bench/src/phases/validity/**` | `host-report.ts`, `validity.ts` · §3.5 and the `ValidityReport` block of §3.4 |
| C Memory | `packages/footprint/**`; `packages/bench/src/sampling/**` | `memory.ts` · §3.1 |
| D Cap | `packages/bench/src/phases/cache/**`; `packages/bench/src/hold/**`; `apps/cli/src/commands/hold*.ts` | `cache-state.ts` · the `CacheState` block of §3.4 |
| E Recipes | `packages/recipes/**`; `recipes/*.json` | `recipe.ts` · §3.2 |
| F Reports | `packages/bench/src/record/report.ts`, `packages/bench/src/record/report/**`; `packages/bench/src/phases/parity/**`; `apps/cli/src/commands/bench-report*.ts` | `parity.ts` · the `ParityReport` block of §3.4 |
| G Runner | `packages/bench/src/runner/**`; `packages/bench/src/record/{index,model}.ts`; `packages/bench/src/lock/**`; `packages/bench/src/index.ts`; `apps/cli/src/commands/bench.ts`, `bench.test.ts` | `bench-record.ts` · §3.3 |
| H Gateway | `packages/gateway/**` | none: `GatewayConfig` is frozen |
| I Models | `packages/models/**`; `apps/cli/src/commands/{models,pull,import}*.ts` | none: the catalogue is frozen |
| J CLI | three stories with separate files: `apps/cli/src/commands/inspect*.ts` (P0-66); `apps/cli/src/{cli,main,command,version,index}.ts`, `apps/cli/src/commands/net*.ts`, `apps/cli/test/**`, `packages/net/**`, `docs/privacy.md` §3 and §4 (P0-67); `apps/cli/src/commands/{status,clean}*.ts`, `docs/privacy.md` §6 (P0-68) | none |
| K Documents | `docs/method.md`; `docs/third-party.md` | none |

### Order

| Step | Free at the same time | Notes |
|---|---|---|
| 1 | P0-38 · P0-39 · P0-64 · P0-65 · P0-69 | The two openers, and three stories that need neither. |
| 2 | P0-40 · P0-45 · P0-48 · P0-50 · P0-52 · P0-54 · P0-58 · P0-66 · P0-67 | The first story of each lane. P0-68 follows P0-72, which follows P0-64 and P0-65. |
| 3 | each lane goes on in the order of its rows | Lane G is the longest chain: six stories. |
| 4 | P0-70 | Alone: it writes across `packages/bench`. |
| 5 | P0-71 | The owner, on the Mac. |

| ID | Item | Lane | Status | Depends on |
|---|---|---|---|---|
| P0-38 | Round 4 skeleton: stubs, seams and shared files | opener | done | P0-37 |
| P0-39 | FakeEngine modes for round 4 | opener | done | P0-37 |
| P0-40 | Reasoning tokens and answer checks † | A | done | P0-38, P0-39 |
| P0-41 | Prompt-cache reuse check and the engine's own counters † | A | done | P0-40 |
| P0-42 | Prompts from real text and code † | A | done | P0-41 |
| P0-43 | The missing sized workloads † | A | open | P0-42 |
| P0-44 | Agent-session workload | A | blocked-owner | P0-43 |
| P0-45 | Low Power Mode, thermal source and host facts † | B | done | P0-38 |
| P0-46 | Quiet-machine pre-flight | B | done | P0-45 |
| P0-47 | In-run reason for a missed footprint peak | B | open | P0-46, P0-49 |
| P0-48 | Kernel peak cross-check † | C | done | P0-38 |
| P0-49 | Paging evidence † | C | done | P0-48 |
| P0-50 | Enforcement that cannot fail silently † | D | done | P0-38 |
| P0-51 | `hold`: a command under the cap, and a report | D | done | P0-50 |
| P0-52 | Recipes: pinned reservations, required placeholders, engine output † | E | done | P0-38 |
| P0-53 | Recipes for mlx-lm, Ollama and LM Studio | E | blocked-owner | P0-52 |
| P0-54 | Compare memory and latency, not only speed † | F | done | P0-38 |
| P0-55 | Report content | F | done | P0-54 |
| P0-56 | Thresholds from a file, and the 4K prefill line | F | open | P0-55, P0-43 |
| P0-57 | Compare across engines and quantisations; rows that did not fit | F | open | P0-56, P0-47, P0-58 |
| P0-58 | A record when the engine dies under the cap † | G | done | P0-38, P0-39 |
| P0-59 | Matrix order, wall cap and crash journal † | G | done | P0-58 |
| P0-60 | Run guards | G | done | P0-59, P0-46, P0-50, P0-52 |
| P0-61 | Model facts and the served model in the record | G | done | P0-60 |
| P0-62 | Run ergonomics | G | open | P0-61, P0-74 |
| P0-63 | Recheck after an engine update | G | open | P0-62, P0-54 |
| P0-64 | Gateway: `x-api-key`, path list, content type, idle timeout | H | done | — |
| P0-65 | `models info`, `models verify` and JSON listings | I | done | — |
| P0-66 | `memfit inspect` | J | open | P0-38 |
| P0-67 | CLI shell: help per command, suggestions, `--offline` everywhere, `net log` | J | open | P0-38 |
| P0-68 | `memfit status` and `memfit clean` | J | open | P0-38, P0-72 |
| P0-69 | Documents in step | K | done | — |
| P0-70 | Round 4 close: method `bench/4`, report evidence, documents | close | open | P0-43, P0-47, P0-49, P0-51, P0-52, P0-57, P0-63, P0-66, P0-67, P0-68, P0-69, P0-74 |
| P0-71 | K1 preparation on the Mac | owner | blocked-owner | P0-70 |
| P0-72 | Read-only lookups for `memfit status` | H, I | done | P0-64, P0-65 |
| P0-73 | Gateway tests on a loaded host | H | done | P0-64, P0-72 |
| P0-74 | Tests that fail only on a loaded host | D, E, F, G, H | open | P0-51, P0-52, P0-55, P0-61, P0-73 |

### Not in this round

- **Needs an owner or ADR decision:** engine-specific routes such as `/props` and `/metrics`
  (ADR 0008 §3); new recipe fields, placeholders and variants (ADR 0008 §2, §4); a key for
  benched engines; a stock / tuned track and `bench --tune`; a second validity tier for
  `community` rows; `watch <pid>` and attach mode; a gateway that reads request bodies
  (ADR 0004 §5); `MEMFIT_HOME` and a config file (both touch defaults that frozen contracts
  describe); a cache of model digests.
- **Needs real rows:** context and budget sweeps, concurrency, noise-aware verdicts, named
  baselines and history, quantisation loss, calibration of the estimator.
- **Belongs to an existing story:** additions to `doctor` (W1-03), `plan` (W1-05), the
  results checker (W1-10), the site (W1-11, W1-16) and the release (W2-01). They are proposed
  to the owner with those stories, not here.

### P0-38 — Round 4 skeleton: stubs, seams and shared files

**Feature:** ADR 0009 §3 · **Wave:** P0 · **Lane:** opener · **Deps:** P0-37

The one story of the round that edits hot files. It changes no behaviour: it moves code and
adds empty places, so that the lanes never meet in one file.

- **Owns:** the hot files `apps/cli/src/registry.ts`, `packages/bench/package.json`,
  `pnpm-lock.yaml`, `eslint.config.mjs` (the `bench` entry of `GRAPH`), `scripts/gate.sh` and
  `packages/contracts/src/index.ts`; `apps/cli/src/commands/{inspect,status,clean,net}.ts`
  (new stubs); `apps/cli/src/commands/bench*.ts`; `apps/cli/test/cli.test.ts`;
  `packages/contracts/src/{workload,bench-record}.ts`; `packages/contracts/{test,scripts}/**`;
  `packages/bench/src/{runner,workloads}/**`; `packages/footprint/{src,test}/**`;
  `docs/architecture/data-contracts.md` (§2, §3.3 and a new §3.12).
- **Reads:** ADR 0009; this section; `packages/bench/src/runner/index.ts`;
  `scripts/check-rules.mjs`.
- **Build:**
  - Commands: `inspect`, `status`, `clean` and `net` are registered as stubs that print
    "not implemented" and exit 2, as P0-01 did for the first commands.
  - Dependency: `@memfit/bench` may import `@memfit/gguf-meta` (manifest, lockfile and the
    lint graph).
  - Gate: the test step runs with `HOME` on a new temporary directory, removed afterwards, so
    that no test reads or writes the real `~/.memfit`.
  - CLI: the `--report` / `--compare` branch of `bench.ts` and its usage lines move to
    `bench-report.ts`; `bench.ts` hands over to it.
  - Contracts: a new `workload.ts` takes `benchWorkloadNameSchema`, `benchResultsSchema`, the
    latency shape and the prompt-size shape out of `bench-record.ts`, unchanged, and adds an
    empty strict `requestEvidenceSchema`. The record gains the optional field `requests` of
    that type. §3.12 documents the file and the documentation test covers it.
  - Workloads: `DEFAULT_WORKLOADS` (today's five) is what the runner, the matrix, the dry run
    and the CLI select when no workload is named; `WORKLOAD_NAMES` stays the list of accepted
    names. `requestEvidence(runs, size)` returns nothing yet; the runner stores what it
    returns in `requests`.
  - Memory: `mergeSeries` in `@memfit/footprint` joins the series of several launches the way
    `runner/index.ts` does inline today (quality, tree changes, source, residency, rate, peak,
    sample offsets), and the runner calls it.
- **AC:**
  1. The gate is green. No existing test changes what it expects, apart from the command
     list and the imports of moved names.
  2. The same FakeEngine run writes a record with the same `configuration.id` before and
     after, and the record fixtures written before still validate.
  3. Each new command exits 2 with "not implemented" and appears in the help.
  4. A test proves that the test step of the gate sees a `HOME` other than the user's.
  5. The `mergeSeries` tests cover what the inline code covered: the lowest rate, the longest
     gap, a launch without quality values, the sample offsets.
  6. The self-check of the lint rules passes with the new graph edge.
- **Stop if:** a seam cannot be cut without changing the bytes of a record, or a test needs
  the real home directory.

### P0-39 — FakeEngine modes for round 4

**Feature:** F02 · **Wave:** P0 · **Lane:** opener · **Deps:** P0-37

Every lane tests against FakeEngine. The modes they need are added once, here, so that no
later story has to edit the package from outside lane A.

- **Owns:** `packages/engine-fake/**`.
- **Reads:** `packages/engine-fake/src/{options,server,tokens}.ts`; engine-contract §5 and §7.
- **Build:** options, each off by default:
  - Reasoning: a number of events with `delta.reasoning_content` before the content;
    `usage.completion_tokens` counts both kinds.
  - Prompt cache: `usage.prompt_tokens_details.cached_tokens` and `timings.cache_n`, as a
    fixed number or as the words a prompt shares with the one before.
  - Engine timings: `timings.prompt_n`, `predicted_n`, `prompt_per_second` and
    `predicted_per_second`, with a factor that makes them differ from the wall clock.
  - Answers: a chosen `finish_reason`, a marker for a truncated prompt, an answer without a
    token.
  - Stall: a pause of a given length before a given token.
  - Death: exit with a code or a signal at launch, after a number of tokens, or while idle,
    with a text on stderr.
  - Readiness: the health route answers ready while the chat route still refuses for a given
    time.
  - Identity: the version the probe reports, and `/v1/models` with a settable model name.
- **AC:**
  1. One test per mode against the running server.
  2. With every option off the server behaves as before: the existing tests pass unchanged
     and the timing tests keep their medians.
- **Stop if:** a mode needs a new dependency.

### P0-40 — Reasoning tokens and answer checks

**Feature:** F02 · **Wave:** P0 · **Lane:** A · **Deps:** P0-38, P0-39

The client times only `delta.content` events. A model that streams its reasoning separately
sends fewer content events than `completion_tokens`, and `measure` then throws "content event
count differs from completion token usage". Both catalogue models are reasoning models.

- **Owns:** `packages/bench/src/{client,workloads}/**`; contracts `workload.ts`;
  data-contracts §3.12.
- **Reads:** `packages/bench/src/client/index.ts` (stream handling);
  `packages/bench/src/workloads/index.ts` (`measure`);
  `packages/bench/src/phases/parity/index.ts`.
- **Build:**
  - Every generated-token event is timed: content, and reasoning in `delta.reasoning_content`
    or `delta.reasoning`. `text` and `pieces` stay content only, so parity compares what it
    compared before.
  - `ttftMs` is the first event of either kind; `firstAnswerMs` is the first content event.
    The decode rate uses all timed events against `completion_tokens`.
  - A measured request is rejected like an incomplete stream when the engine reports the
    prompt as truncated, or when the answer has no generated token.
  - `requests` stores the smallest and the largest number of reasoning events over the
    measured requests, and the median `firstAnswerMs`.
- **AC:**
  1. FakeEngine with reasoning events: `decode-8k` completes, the rate is within the existing
     tolerance of the scripted rate, and the record carries the counts.
  2. Without reasoning events every result equals today's.
  3. A truncated prompt and an empty answer each end the workload with an error that names
     the cause.
  4. A parity run on a reasoning stream compares content only.
- **Stop if:** a reasoning stream cannot be timed through the OpenAI chat route (ADR 0008 §3).

### P0-41 — Prompt-cache reuse check and the engine's own counters

**Feature:** F02 · **Wave:** P0 · **Lane:** A · **Deps:** P0-40

Every measured prompt starts with a unique word, so that no request reuses a cached prefix.
Nothing checks that the engine agreed. The engine's own rates are not kept either.

- **Owns:** `packages/bench/src/{client,workloads}/**`; contracts `workload.ts`;
  data-contracts §3.12.
- **Reads:** `packages/bench/src/client/index.ts`; engine-contract §5.
- **Build:**
  - Where the engine reports them, the client reads the cached prompt tokens
    (`usage.prompt_tokens_details.cached_tokens`, `timings.cache_n`) and the engine's own
    counts and rates (`timings.prompt_n`, `predicted_n`, `prompt_per_second`,
    `predicted_per_second`).
  - A measured request with more cached tokens than the template reserve
    (`TEMPLATE_RESERVE_TOKENS`) is rejected like an incomplete stream.
  - `requests` stores whether the engine reported cached tokens, the largest count, the
    median of the engine's decode and prefill rates, and the largest relative difference
    between the engine's rate and memfit's. There is no threshold yet: X1 sets one.
- **AC:**
  1. FakeEngine reports 3,000 cached tokens on a measured request: the workload ends with an
     error that names the request and the count.
  2. A count within the reserve passes and is recorded.
  3. An engine that reports neither value: `requests` says so and nothing fails.
  4. With engine timings skewed by 20 %, the recorded difference is within one percentage
     point of 20 %.
- **Out of scope:** a validity threshold for the clock difference; the metrics route.

### P0-42 — Prompts from real text and code

**Feature:** F02 · **Wave:** P0 · **Lane:** A · **Deps:** P0-41

Prompts are random draws from 64 common words. Word salad routes the experts of a MoE model
unlike code or prose, so speed and memory can differ from real use.

- **Owns:** `packages/bench/src/{client,workloads}/**`; contracts `workload.ts`;
  data-contracts §3.12.
- **Reads:** `packages/bench/src/workloads/{index,sizing}.ts`; ADR 0007.
- **Build:**
  - A corpus written for memfit: original text under the repository licence, with no
    third-party material (ADR 0007). TypeScript source and English technical prose, about
    half each, at least 6,000 words in passages. It lives in TypeScript modules under
    `packages/bench/src/workloads/corpus/`, so the bundle carries it.
  - A prompt is its label line followed by passages in an order seeded by the label, cut to
    exactly the number of words asked for. The label line still names the workload and the
    request, so no two requests share a prefix.
  - `requests` stores the corpus digest and, from the sizing pass, the tokens per word and
    the template overhead.
- **AC:**
  1. A prompt is the same for the same label and word count, has exactly that many
     whitespace-separated words, and two labels give different first lines.
  2. The sizing pass converges within its request limit on FakeEngine at 1.3 tokens per word
     and with the irregular tokenizer.
  3. The record round-trips with the corpus digest and the sizing values.
  4. The FakeEngine timing tests keep their medians within the current tolerance.
- **Out of scope:** the method version (P0-70).
- **Stop if:** the sizing pass no longer converges within six requests per workload.

### P0-43 — The missing sized workloads

**Feature:** F02 · **Wave:** P0 · **Lane:** A · **Deps:** P0-42

One K1 outcome is "decode holds but prefill < 30 tok/s at 4K" (joint session, K1 table). No
4K workload exists, so that outcome cannot be read from records.

- **Owns:** `packages/bench/src/{client,workloads}/**`; contracts `workload.ts`;
  data-contracts §3.12.
- **Reads:** `packages/bench/src/workloads/index.ts`; `packages/bench/src/runner/dry-run.ts`.
- **Build:** `prefill-cold-4k` (4096), `prefill-cold-16k` (16384), `ttft-warm-8k` (8192) and
  `ttft-warm-32k` (32768), each with one output token and defined like its siblings. They are
  not in `DEFAULT_WORKLOADS`: `--workload` or a matrix cell selects them.
- **AC:**
  1. Each runs against FakeEngine at a context that fits and is skipped at one that does not.
  2. A run without `--workload` still measures today's five.
  3. A matrix cell accepts the new names, the dry run estimates them and the records
     validate.
- **Out of scope:** the K1 table (P0-56); the K1 matrix files (P0-71).
- **Stop if:** the dry run needs a change in the runner to estimate them.

### P0-44 — Agent-session workload

**Feature:** F02 · **Wave:** P0 · **Lane:** A · **Deps:** P0-43 · waits for the owner

A scripted session of several turns: a tools block of 15 to 25 thousand tokens, a context
that grows, one turn that changes the prefix. Results: the peak over the session, the time to
first token per turn, the cached tokens per turn. It is the largest story of the round and
adds v0 fields.

- **Owner first:** whether it is built before K1 and whether it joins the K1 matrix. The
  story is specified when the row is set to `open`.

### P0-45 — Low Power Mode, thermal source and host facts

**Feature:** F03 · **Wave:** P0 · **Lane:** B · **Deps:** P0-38

Low Power Mode slows the chip on mains power too, and no check reads it. The thermal state
comes from `pmset -g therm`, which shows recorded warnings only.

- **Owns:** `packages/host-probe/src/hardware/**`; `packages/bench/src/phases/validity/**`;
  contracts `host-report.ts`, `validity.ts`; data-contracts §3.5 and the `ValidityReport`
  block of §3.4.
- **Reads:** `packages/host-probe/src/hardware/{index,parse}.ts`; ADR 0002 §2.
- **Build:**
  - One `osascript -l JavaScript` call, limited in time, reads `NSProcessInfo`
    (`isLowPowerModeEnabled`, `thermalState`) and Metal's `recommendedMaxWorkingSetSize`.
    `sysctl hw.model` gives the Mac model.
  - `HostReport` gains `lowPowerMode`, `model`, `gpuWorkingSetBytes` and `notes`: one line
    for each value that could not be read, with the default used. Today those lines go to a
    callback that nobody shows.
  - Thermal: `thermalState` maps to `nominal`, `fair`, `serious` or `critical` and is the
    first source; `pmset` stays as the fallback. The in-run probe uses the same source and
    reads it at most once every five seconds.
  - Pre-flight: Low Power Mode on gives the reason `low power mode`. An unreadable value
    gives `low power mode unreadable`, as an unreadable power source counts as battery. The
    pre-flight block records the value.
  - The new host fields stay out of the machine fingerprint.
- **AC:**
  1. Fixtures for on, off and unreadable give the field and the reason.
  2. `thermalState` 1 gives `thermal: fair` and INVALID; a failed `osascript` falls back to
     `pmset`.
  3. A FakeEngine record round-trips with the new fields and keeps its `machineSha256`.
  4. `notes` names an unset wire limit.
  5. Where `osascript` exists, an opt-in test reads the three values with the real tool.
- **Stop if:** a value needs root or native code.

### P0-46 — Quiet-machine pre-flight

**Feature:** F03 · **Wave:** P0 · **Lane:** B · **Deps:** P0-45

The free-memory check uses `os.freemem`, which leaves out the file cache and reads low on
macOS: with a warm model file it can fail a machine that has room. No check sees another
engine that already holds a model.

- **Owns:** `packages/host-probe/src/{hardware,memory}/**`;
  `packages/bench/src/phases/validity/**`; contracts `host-report.ts`, `validity.ts`;
  data-contracts §3.5 and the `ValidityReport` block of §3.4.
- **Reads:** `packages/host-probe/src/memory/{index,parse}.ts`;
  `packages/bench/src/phases/validity/index.ts` (`checkPreflight`).
- **Build:**
  - `HostReport` gains `availableBytes`: the free, inactive, speculative and purgeable pages
    of `vm_stat`, which macOS can hand out without swapping. The pre-flight compares it with
    the minimum and records it next to `freeBytes`. The minimum stays provisional until X1.
  - `HostReport` gains `otherEngines`: running model servers from a fixed list of program
    names (`llama-server`, `ollama`, LM Studio, `mlx_lm` and the like) whose resident size
    is above 1 GiB, with the name and the size only. Each gives the reason
    `another engine holds memory: <name> <GiB>`.
  - A program outside the list never enters a record.
- **AC:**
  1. A `vm_stat` fixture with many inactive pages passes where `freeBytes` alone failed, and
     both values are in the record.
  2. A process list with a 5 GiB `ollama` gives the reason; one of 200 MiB does not.
  3. A process that is not on the list is not recorded.
  4. Both checks show in `--dry-run`, which already uses `checkPreflight`.
- **Stop if:** the process list needs more than `ps`.

### P0-47 — In-run reason for a missed footprint peak

**Feature:** F03 · **Wave:** P0 · **Lane:** B · **Deps:** P0-46, P0-49

- **Owns:** `packages/bench/src/phases/validity/**`; contracts `validity.ts`;
  data-contracts, the `ValidityReport` block of §3.4.
- **Reads:** `packages/contracts/src/memory.ts` (after P0-48 and P0-49); ADR 0002 §2.
- **Build:**
  - `inRunReasons` compares the kernel's peak (P0-48) with the sampled footprint maximum.
    When the kernel's is higher by more than the tolerance (provisional: the larger of 1 %
    and 64 MiB), the run gets the reason
    `footprint peak missed between samples: kernel <MiB>, sampled <MiB>`.
  - A series without the kernel value gets no reason.
  - Page-outs and purgeable memory (P0-49) stay evidence. Whether either becomes a rule is
    for X1 and ADR 0002 §2.
- **AC:**
  1. A series whose kernel peak is 300 MiB above the sampled maximum is INVALID with the
     reason; one within the tolerance is not.
  2. A series without the value, and every existing fixture, keep their verdict.
- **Stop if:** the rule needs a field the memory contract does not have.

### P0-48 — Kernel peak cross-check

**Feature:** F01 · **Wave:** P0 · **Lane:** C · **Deps:** P0-38

At 10 Hz a spike between two samples is missed. `footprint -j` also reports the lifetime peak
of each process; the parser drops it.

- **Owns:** `packages/footprint/**`; `packages/bench/src/sampling/**`; contracts `memory.ts`;
  data-contracts §3.1.
- **Reads:** `packages/footprint/src/{run,sampler,series}.ts`;
  `packages/footprint/src/parse/footprint-json.ts`; ADR 0002.
- **Build:**
  - The parser keeps `phys_footprint_peak` per process. The series gains `kernelPeakBytes`,
    the sum over the tree of the last peak each process reported, and `sampledPeakBytes`,
    the largest sampled footprint. `mergeSeries` keeps the largest of each.
  - The warnings the sampler raises (a missing tool, unreadable residency, output that does
    not parse) are kept in the series as `notes`, at most 20.
  - `peakCp6Bytes` does not change.
- **AC:**
  1. A fixture from the real tool with the peak parses. A fake recorder with a spike between
     two samples gives a kernel peak above the sampled one.
  2. Output without the field leaves `kernelPeakBytes` out.
  3. The series round-trips, and a merged series has the largest values.
  4. Where `footprint` exists, the real-tool test finds the field with the options the
     sampler uses.
- **Stop if:** the peak is reported only with categories on, and that lowers the achieved
  rate below the requested one: report both rates.

### P0-49 — Paging evidence

**Feature:** F01 · **Wave:** P0 · **Lane:** C · **Deps:** P0-48

A purgeable cache is in neither half of the CP6 peak, and the swap in use can stay level
while pages go out and come back.

- **Owns:** `packages/footprint/**`; `packages/bench/src/sampling/**`; contracts `memory.ts`;
  data-contracts §3.1.
- **Reads:** `packages/footprint/src/{sampler,series}.ts`;
  `packages/footprint/src/parse/{system,top}.ts`; ADR 0002.
- **Build:**
  - From the `vm_stat` reading each tick already takes: page-ins, page-outs, swap-ins and
    swap-outs over the run, the lowest free memory seen, and the system's purgeable pages
    per sample.
  - From `top`, at most once a second so that the footprint rate is not affected: the
    purgeable memory of the process tree. The series keeps its largest value.
  - `mergeSeries` adds the counters and keeps the lowest floor and the largest purgeable
    value.
  - The CP6 peak and the validity rule do not change (ADR 0002). X1 reads these values and
    decides.
- **AC:**
  1. Fixtures give the deltas; a tick that cannot be read never gives a negative delta.
  2. With the once-a-second reading the achieved footprint rate stays at or above the
     requested one (fake clock).
  3. The series round-trips, and series written before still validate.
- **Stop if:** the value for the process tree needs root.

### P0-50 — Enforcement that cannot fail silently

**Feature:** F04 · **Wave:** P0 · **Lane:** D · **Deps:** P0-38

When the ballast cannot be placed, `placeBallast` warns and answers `unenforced`. The run goes
on, and its record can be valid, with only the label `unenforced` to show that `--enforced`
did nothing.

- **Owns:** `packages/bench/src/phases/cache/**`; contracts `cache-state.ts`; data-contracts,
  the `CacheState` block of §3.4.
- **Reads:** `packages/bench/src/phases/cache/{ballast,index}.ts`;
  `packages/bench/src/runner/index.ts` (how reasons are collected); ADR 0002 §4.
- **Build:**
  - With `--enforced`, an outcome of `unenforced`, or of `enforced` without `wiredVerified`,
    adds the reason `enforcement: <N> GB requested, not applied: <why>` to the cache report.
    That makes the record INVALID.
  - The enforcement report gains optional details: for `unenforced` the requested bytes and
    the reason; for `enforced` the measured baseline, the starter that wired the ballast and
    the wire limit.
- **AC:**
  1. A FakeEngine run with ballast tools that fail writes an INVALID record with the reason
     and the label `unenforced`, and ends with the exit status for no valid measurements.
  2. A verified ballast records the details, and a cold workload carries them in every trial.
  3. A run without `--enforced` is unchanged.
- **Out of scope:** stopping before the engine starts (`--require-enforced`, P0-60).
- **Stop if:** the reason cannot reach the record without a change in the runner.

### P0-51 — `hold`: a command under the cap, and a report

**Feature:** F04 · **Wave:** P0 · **Lane:** D · **Deps:** P0-50

- **Owns:** `packages/bench/src/hold/**`; `apps/cli/src/commands/hold*.ts`.
- **Reads:** `packages/bench/src/hold/index.ts`; `packages/bench/src/runner/matrix.ts`
  (`preventSleep`); the P0-37 story.
- **Build:**
  - `memfit hold --enforced <GB> -- <command…>` places the ballast, starts the command from
    its argv with no shell, passes interrupts on, releases the ballast when the command ends
    and exits with its status. If the cap is lost, it ends the command and exits 1.
  - While it holds, the Mac is kept awake, as the matrix does.
  - On release it prints the time held, the swap at the start and at the end, the worst
    pressure level and whether the ballast stayed wired, and warns when swap grew.
- **AC:**
  1. The command's exit status is passed on, and the ballast is released before the lock.
  2. A lost ballast ends the command and exits 1.
  3. A real child process with a tiny ballast leaves no child, no filler and no lock after
     SIGINT.
  4. The report shows a swap growth taken from fixtures.
- **Stop if:** handing the terminal to the command needs a pseudo-terminal.

### P0-52 — Recipes: pinned reservations, required placeholders, engine output

**Feature:** F06 · **Wave:** P0 · **Lane:** E · **Deps:** P0-38

An engine can reserve memory that no flag of the recipe shows. The review of 2026-12-26 found
that `llama-server` keeps a prompt cache in RAM (8192 MiB by default) and context checkpoints
per slot. They count against the cap and are not part of the model.

- **Owns:** `packages/recipes/**`; `recipes/*.json`.
- **Reads:** ADR 0007; ADR 0008; the `source` documents of each recipe.
- **Build:**
  - Each `llama.cpp` recipe sets the prompt-cache size and the checkpoint count in its argv
    instead of leaving the default. Every flag comes from a public document, which joins the
    recipe's `source` list.
  - The recipe check rejects a recipe whose launch does not use both `${model}` and
    `${port}`.
  - A launched engine keeps the last 4 KiB of its stderr for the whole run, not only when
    the launch fails, and its handle returns them.
  - No `versions` range changes here: a range needs a run on the Mac (P0-71).
- **AC:**
  1. The expanded argv of each changed recipe contains the pins (snapshot), and the recipe
     check of the gate passes.
  2. A negative fixture without `${port}` fails the check.
  3. A FakeEngine that writes to stderr and dies mid-run gives its last lines through the
     handle.
- **Stop if:** a flag is not in a public document for the whole version range of a recipe.
  Leave that recipe as it is and report; P0-71 settles it on the Mac.

### P0-53 — Recipes for mlx-lm, Ollama and LM Studio

**Feature:** F06 · **Wave:** P0 · **Lane:** E · **Deps:** P0-52 · waits for the owner

The engines most Mac users run have no recipe. Each needs something a recipe cannot say
today: a step that loads a model into a daemon, the model name to send, a readiness check
beyond the health route, and what `${capMib}` limits.

- **Owner first:** how recipes may grow (ADR 0008 §2 and §4), who owns `recipes/`, and the
  go for installing the engines and for one validation run each on the Mac. The story is
  specified when the row is set to `open`.

### P0-54 — Compare memory and latency, not only speed

**Feature:** F07 · **Wave:** P0 · **Lane:** F · **Deps:** P0-38

`--compare` compares the median rate only. A build that needs 2 GiB more passes.

- **Owns:** `packages/bench/src/record/report.ts`, `packages/bench/src/record/report/**`;
  `apps/cli/src/commands/bench-report*.ts`.
- **Reads:** `packages/bench/src/record/report.ts` (`compareRecords`); method §8.
- **Build:**
  - Each pair also compares the CP6 peak, the p50 time to first token and, for decode, the
    median time between tokens.
  - A pair fails when the peak grows by more than `--memory-tolerance <pct>` (default 2,
    provisional) or a latency worsens by more than `--tolerance`.
  - The table and `--json` show the values. The exit status rules stay.
- **AC:**
  1. Two sets with equal speed and a peak 2 GiB higher fail, and the output names memory.
  2. A peak within the tolerance passes.
  3. Rows without the latency block show `?` and do not fail.
- **Stop if:** the comparison needs a change in the comparison keys (lane B until P0-57).

### P0-55 — Report content

**Feature:** F07 · **Wave:** P0 · **Lane:** F · **Deps:** P0-54

- **Owns:** `packages/bench/src/record/report.ts`, `packages/bench/src/record/report/**`;
  `packages/bench/src/phases/parity/**`; `apps/cli/src/commands/bench-report*.ts`.
- **Reads:** `packages/bench/src/record/report.ts`;
  `packages/bench/src/phases/parity/store.ts`.
- **Build:**
  - Each row says what it was measured under: cap, enforcement and whether it was verified,
    cache state, context, repetitions, engine version and its range check, labels.
  - The peak in GiB with the headroom to the cap, and the footprint when the engine was
    ready, at the peak and at the end, taken from the samples.
  - A count of INVALID rows by reason.
  - `--filter recipe=…,workload=…,status=…` and `--sort <column>`.
  - Directories are read with their subdirectories. A JSON file that is not a bench record
    is skipped and counted; it is not fatal.
  - One record given as a file is printed in full.
  - Parity: the result per row; `--parity-refs` lists the stored references and
    `--parity-forget <id>` removes one.
- **AC:**
  1. A report over fixtures shows the conditions, the headroom and the three footprint
     values of a row.
  2. A directory with a subdirectory and a foreign JSON file is read, and the report says
     how many files it skipped.
  3. A filter and a sort change the rows as asked; an unknown column exits 2.
  4. A stored parity reference is listed and, after `--parity-forget`, gone.
- **Stop if:** a value is not in the record.

### P0-56 — Thresholds from a file, and the 4K prefill line

**Feature:** F07 · **Wave:** P0 · **Lane:** F · **Deps:** P0-55, P0-43

- **Owns:** `packages/bench/src/record/report.ts`, `packages/bench/src/record/report/**`;
  `apps/cli/src/commands/bench-report*.ts`.
- **Reads:** `packages/bench/src/record/report.ts` (`k1Table`);
  `docs/analysis/role-reviews-2026-11-26/11-joint-session.md` (the K1 outcome table).
- **Build:**
  - `--thresholds <file>`: a JSON list of checks, each a workload, a statistic (`median` or
    `min`), a comparison and a value, plus an optional cap for the peak. The report prints
    pass or fail per check with the row it used, and exits 1 when a check fails.
  - `--k1` is the same code with the built-in K1 list. Its table and its verdict do not
    change.
  - Below the K1 table one more line: `prefill-cold-4k`, the median against 30 tok/s, named
    as the K1 outcome it decides. It does not change the K1 verdict.
- **AC:**
  1. The K1 output for the existing fixtures is the same, apart from the new line.
  2. A thresholds file with a failing check exits 1 and names the check; a malformed file
     exits 2.
  3. The new line says pass, fail or "not measured".
- **Stop if:** the K1 verdict would change.

### P0-57 — Compare across engines and quantisations; rows that did not fit

**Feature:** F07 · **Wave:** P0 · **Lane:** F · **Deps:** P0-56, P0-47, P0-58

- **Owns:** `packages/bench/src/record/report.ts`, `packages/bench/src/record/report/**`;
  `apps/cli/src/commands/bench-report*.ts`; `packages/bench/src/phases/validity/**` (the
  comparison keys only; lane B is finished by then).
- **Reads:** `packages/bench/src/phases/validity/index.ts` (`comparisonKey`,
  `assertComparable`); method §8; the failure document of P0-58.
- **Build:**
  - Comparison modes `cross-engine` (the same model file, machine, cap, context and
    workload; another recipe) and `cross-quant` (the same engine build, machine, cap and
    workload; another file of the same model). The launch gate needs three engines side by
    side under one cap.
  - The report lists the failure documents of P0-58 as rows that did not fit, with the
    phase, the exit class and the last footprint. In a comparison such a side shows as "did
    not fit", and the pair fails.
- **AC:**
  1. Two FakeEngine recipes on one model under one cap compare in `cross-engine`; in
     `strict` the same pair is refused as today.
  2. Two model files compare in `cross-quant`; a third difference is refused.
  3. A failure document appears in the report, and a pair with one makes the comparison
     fail.
- **Stop if:** a mode needs a field that is not in the record.

### P0-58 — A record when the engine dies under the cap

**Feature:** F02, F07 · **Wave:** P0 · **Lane:** G · **Deps:** P0-38, P0-39

When the engine exits or is killed during the launch or a workload, the run throws and writes
nothing. "It does not fit under this cap" is the answer a user needs most, and it is lost.

- **Owns:** `packages/bench/src/runner/**`; `packages/bench/src/record/index.ts`;
  `packages/bench/src/index.ts`; contracts `bench-record.ts`;
  `apps/cli/src/commands/bench.ts`, `bench.test.ts`; data-contracts §3.3.
- **Reads:** `packages/bench/src/runner/{index,matrix}.ts`;
  `packages/contracts/src/canonical.ts`.
- **Build:**
  - A sealed failure document, `memfit.bench-failure/0`, defined in `bench-record.ts` and
    written under `<out>/failures/`: configuration, host, engine, model, cache, enforcement,
    the phase (`launch`, `sizing`, `warm-up`, `measure`, `parity`), the exit class
    (`exit-code`, `signal`, `timeout`, `refused`) with the code or the signal, the memory
    series up to the end, and the reasons. `id` and `hash` as for a record.
  - Ballast and lock are released as today.
  - A run whose workloads all ended this way exits with the status for no valid
    measurements. A matrix cell counts as INVALID, not as an error, and resume does not
    repeat it.
- **AC:**
  1. FakeEngine killed after some tokens under a fake cap: a failure document with the phase
     `measure`, the class `signal`, samples and a seal that verifies.
  2. FakeEngine that exits at launch: the phase is `launch`.
  3. A healthy run writes no failure document.
  4. After each case no ballast, no engine and no lock remain, and the exit status is 4.
  5. In a matrix the cell is INVALID and the log names the document.
- **Out of scope:** the report (P0-57); the engine's stderr and jetsam reports (P0-60).
- **Stop if:** sealing the document needs a change in `canonical.ts`.

### P0-59 — Matrix order, wall cap and crash journal

**Feature:** F02 · **Wave:** P0 · **Lane:** G · **Deps:** P0-58

Cells run in file order. With several engines in one file each engine always meets the same
thermal and cache history, and an effect of the order can pass for a difference between
engines.

- **Owns:** `packages/bench/src/runner/**`; `apps/cli/src/commands/bench.ts`,
  `bench.test.ts`.
- **Reads:** `packages/bench/src/runner/matrix.ts`; the P0-20 story.
- **Build:**
  - The matrix gains `passes` (default 1), `order` (`file`, `interleaved` or `shuffled`) and
    `seed`. With several passes `interleaved` runs every cell once per pass (A B C, A B C);
    `shuffled` orders each pass from the seed. A missing seed is drawn and logged. A/A and
    the canary stay first.
  - A cell is complete in pass p when the output holds at least p valid rows per workload
    for its configuration. Resume uses that.
  - `maxCellMinutes`: a cell that runs longer is stopped, its engine and ballast are
    released, and it is logged as an error.
  - Journal: before a cell starts, its index and pass are written and synced to
    `matrix-journal.json`; when it ends, the entry is closed. An open entry at start means
    the bench or the Mac stopped in that cell: it is reported and skipped, unless
    `--retry-crashed` is given.
  - `--only <n,…>` and `--from <n>` select cells. The summary shows the time per cell, and
    `--json` prints it.
- **AC:**
  1. The same seed gives the same order; the order and the seed are in the matrix log.
  2. With two passes every cell has two valid rows per workload, and a resumed run measures
     only what is missing.
  3. A cell over its limit is stopped and leaves no engine and no ballast.
  4. A journal with an open entry skips that cell and says so; `--retry-crashed` runs it.
  5. `--only` and `--from` run the cells named; a cell number that does not exist exits 2.
- **Stop if:** resume by pass needs a field in the record.

### P0-60 — Run guards

**Feature:** F03, F04 · **Wave:** P0 · **Lane:** G · **Deps:** P0-59, P0-46, P0-50, P0-52

- **Owns:** `packages/bench/src/runner/**`; `packages/bench/src/lock/**`;
  `packages/bench/src/record/index.ts`; contracts `bench-record.ts`;
  `apps/cli/src/commands/bench.ts`, `bench.test.ts`; data-contracts §3.3.
- **Reads:** `packages/bench/src/runner/{index,evidence,matrix}.ts`;
  `packages/bench/src/phases/cache/sweep.ts`; the stories P0-45, P0-46, P0-50, P0-52 and
  P0-58.
- **Build:**
  - `--require-enforced` (matrix: `requireEnforced`): with `--enforced`, a cap that the
    cache phase could not apply stops the workload before the engine starts. A single run
    exits 2 with the reason; a matrix cell is INVALID.
  - A single run keeps the Mac awake as the matrix does. A run in which the wall clock ran
    more than 5 s ahead of the monotonic clock gets the reason
    `system slept during the run`.
  - Leftover engines: the pid and the start time of each launched engine are written into
    the run directory and removed at stop. Under the lock, before the first pre-flight,
    engines left by a killed bench are ended with the guards of the ballast sweep: never
    PID 0, PID 1 or the bench itself, and the command line must match.
  - Between workloads and cells the settle wait also waits, with the same limit, until
    `availableBytes` is back within 512 MiB of the first workload's value, and warns when
    it is not.
  - `--cap-mib` with a recipe that has no `${capMib}` gives a warning, and the dry run
    fails its pre-flight.
  - The failure document and the error of a failed run carry the engine's last stderr lines
    (P0-52) with the home path replaced. A jetsam report written during the run that names
    the engine's pid sets the exit class `killed-by-jetsam`.
  - The in-run thermal order knows `fair`, `serious` and `critical` (P0-45).
  - The runner learns how the engine ended from the launcher: `LaunchedEngine.exited` and
    `EngineExitError` of `@memfit/recipes` (added with P0-52). The `child_process`
    diagnostics channel and the match on the launcher's error text, which P0-58 had to use,
    go.
- **AC:**
  1. With `--require-enforced` and failing ballast tools no engine is started; a single run
     exits 2, a matrix cell is INVALID.
  2. A fake clock pair that jumps gives the sleep reason; a single run starts the
     keep-awake helper.
  3. A stand-in engine left by a killed fixture is ended at the next start; a process whose
     command line does not match is never signalled.
  4. The settle wait ends when memory is back and warns after its limit.
  5. The dry run of a recipe without `${capMib}` and with `--cap-mib` exits 2.
  6. A FakeEngine that dies with a stderr text gives a failure document that carries it.
  7. No runner file subscribes to a diagnostics channel, and the exit class of a launch
     death comes from the typed error, not from its message.
  8. Through the CLI, an enforced single run whose cap was not applied exits 4 (P0-50 proved
     the INVALID record and the exit mapping apart, not together). Skip it if P0-59 added
     the test.
- **Stop if:** a jetsam report cannot be read without root: leave the class out and report.

### P0-61 — Model facts and the served model in the record

**Feature:** F07, F12 · **Wave:** P0 · **Lane:** G · **Deps:** P0-60

- **Owns:** `packages/bench/src/runner/**`; `packages/bench/src/record/{index,model}.ts`;
  contracts `bench-record.ts`; data-contracts §3.3.
- **Reads:** `packages/gguf-meta/src/index.ts`; `packages/bench/src/record/model.ts`;
  ADR 0008 §3.
- **Build:**
  - `describeModel` reads the GGUF header through `@memfit/gguf-meta`: the architecture,
    the quantisation from the file instead of its name, dense or MoE. A directory, or a
    file that is not GGUF, keeps `unknown`.
  - The record stores the memory estimate of `@memfit/gguf-meta` for the run's context
    (weights, KV, total) as `model.estimate`, so that a report can show the estimate next
    to the measured peak.
  - After readiness the runner asks `/v1/models` under the recipe's base path and stores
    the served name. A name that is a path to another file than the one asked for gives the
    reason `engine serves another model: <name>`. No answer is stored as unknown.
- **AC:**
  1. A synthetic GGUF gives its architecture and quantisation in the record; a directory
     gives `unknown`.
  2. The estimate in the record equals what `@memfit/gguf-meta` returns for that context.
  3. FakeEngine serving another file name gives the reason; an alias or no answer does not.
  4. The digest of the model and `configuration.id` do not change.
- **Out of scope:** engine-specific routes such as `/props` (ADR 0008 §3); a cache of model
  digests.
- **Stop if:** the estimate needs a change in the frozen `gguf` contract.

### P0-62 — Run ergonomics

**Feature:** F02 · **Wave:** P0 · **Lane:** G · **Deps:** P0-61, P0-74

- **Owns:** `packages/bench/src/runner/**`; `packages/bench/src/lock/**`;
  `apps/cli/src/commands/bench.ts`, `bench.test.ts`.
- **Reads:** `apps/cli/src/commands/bench.ts`; `packages/models/src/index.ts`;
  `packages/bench/src/runner/{dry-run,engine}.ts`.
- **Build:**
  - `--model <id>` takes a model id of the store as well as a path.
  - `--engine-dir <path>` (matrix: `engineDir`): the working directory of the version probe
    and the engine, for source builds whose recipe starts a relative path.
  - Progress on stderr: one line per phase and per repetition with its value. `--quiet`
    turns it off.
  - The final lines show, per workload, the peak in GiB, the cap, the headroom, the status
    and the reasons. `--json` prints the same for a measured run.
  - `--when-valid [minutes]` waits until the pre-flight passes, names the failing checks
    while it waits, and gives up after the limit with exit 2.
  - `--dry-run` prints the thresholds in force, and the busiest processes when the load is
    the failing check. Those names go to the terminal only, never into a record.
  - A busy lock names its holder: pid, command and start time.
  - Ctrl-C in a single run stops the engine, releases the ballast and the lock, and exits
    130.
- **AC:**
  1. A model id resolves to its file in a temporary store; an unknown id exits 2.
  2. A recipe with a relative program starts from `--engine-dir`.
  3. The summary shows the reasons of an INVALID row; `--json` validates; `--quiet` prints
     no progress.
  4. `--when-valid` starts when a fake pre-flight turns valid and exits 2 at its limit.
  5. SIGINT during a FakeEngine run leaves no engine, no ballast and no lock.
- **Stop if:** resolving a model id needs a change in `@memfit/models`.

### P0-63 — Recheck after an engine update

**Feature:** F02, F07 · **Wave:** P0 · **Lane:** G · **Deps:** P0-62, P0-54

After an engine update nobody knows whether last week's rows still hold.

- **Owns:** `packages/bench/src/runner/**`; `apps/cli/src/commands/bench.ts`,
  `bench.test.ts`.
- **Reads:** `packages/bench/src/record/report.ts` (`compareRecords`, after P0-54);
  `packages/bench/src/runner/{matrix,dry-run}.ts`.
- **Build:** `memfit bench --recheck <dir>`:
  - For every configuration in `<dir>` whose newest valid record was measured with another
    engine version or executable digest than the installed one, it runs the same cell again
    and compares old against new in `cross-build` mode, memory included.
  - Models are found in the store by digest, or given with `--model`.
  - `--dry-run` lists what would run. Exit 0 without a regression, 1 with one, 4 when
    nothing valid was measured.
- **AC:**
  1. With FakeEngine at a new version every old configuration is measured again and
     compared; at the same version nothing runs.
  2. A slower or larger new build exits 1 and names the row.
  3. A model that is neither in the store nor given is reported, and the others still run.
- **Stop if:** an old record does not hold enough to rebuild its cell.

### P0-64 — Gateway: `x-api-key`, path list, content type, idle timeout

**Feature:** F19 · **Wave:** P0 · **Lane:** H · **Deps:** none

- **Owns:** `packages/gateway/**`.
- **Reads:** ADR 0004; `packages/gateway/src/{policy,gateway,token}.ts`;
  `packages/contracts/src/gateway.ts`.
- **Build:**
  - The token is accepted from `Authorization: Bearer` or from `x-api-key`, compared in
    constant time. Two different values are refused. Neither reaches the engine, as today.
  - Only `/v1/…` and `/health` are passed on. Any other path is answered 404 without a
    connection to the engine.
  - A request with a body must be `application/json`. Anything else is refused with 415, so
    a page cannot post a form.
  - When the engine sends nothing for 15 minutes (provisional), the request ends with 504
    and the connection to the engine is closed.
  - `removeToken` deletes the Keychain item and the token file (P0-68 uses it).
- **AC:**
  1. A request with only `x-api-key` passes; a wrong key and two different values are
     refused; the engine never sees either header.
  2. `/slots` and `/props` are answered 404 and FakeEngine sees no connection.
  3. A form post is refused with 415; a JSON post passes.
  4. An engine that goes silent gives 504 after the limit (fake clock), and a stream that
     keeps sending is not cut.
  5. `removeToken` removes both stores with a fake `security`.
- **Stop if:** one of these needs a field in `GatewayConfig`, which is frozen at v1.

### P0-65 — `models info`, `models verify` and JSON listings

**Feature:** F15 · **Wave:** P0 · **Lane:** I · **Deps:** none

- **Owns:** `packages/models/**`; `apps/cli/src/commands/{models,pull,import}*.ts`.
- **Reads:** `packages/models/src/store/{store,partials,gc}.ts`;
  `packages/gguf-meta/src/index.ts`.
- **Build:**
  - `models info <id>`: origin, size, digest, the licence from the catalogue, and the GGUF
    summary (architecture, quantisation, parameters, context limit).
  - `models verify [id]`: hashes the files again and compares them with the digest of the
    catalogue or the one the store recorded. It prints ok, changed, missing or "no digest
    recorded" per model and exits 1 on a change or a missing file. An import records its
    digest from now on.
  - `--json` for `models ls`, `models info`, `pull --list` and `import --list`.
  - The package exports the pulls in progress and the partial downloads (P0-68 uses them).
- **AC:**
  1. `info` of a model in a temporary store shows the summary; an unknown id exits 2.
  2. `verify` reports ok for an untouched file and changed after one byte differs, and
     exits 1.
  3. Each JSON listing parses and holds what the text listing shows.
  4. No command opens a connection (the `net` log stays empty).
- **Stop if:** a digest for imports needs a change in the frozen catalogue contract.

### P0-66 — `memfit inspect`

**Feature:** F12 · **Wave:** P0 · **Lane:** J · **Deps:** P0-38

The GGUF reader is done, and only `plan` would use it.

- **Owns:** `apps/cli/src/commands/inspect*.ts`.
- **Reads:** `packages/gguf-meta/src/index.ts`; `packages/contracts/src/gguf.ts`.
- **Build:** `memfit inspect <file.gguf | model id> [--ctx <tokens>…] [--json]` reads the
  header only and prints: dense or MoE with the expert counts, the tensors by quantisation,
  the tokenizer, the context limit and the memory breakdown per context (4K to 64K by
  default). No engine and no network.
- **AC:**
  1. A synthetic GGUF built in the test prints its facts; `--json` validates against the
     frozen `gguf` contract.
  2. A model id resolves through a temporary store.
  3. A file that is not GGUF exits 1 with the reader's message; a missing file exits 2.
- **Stop if:** the output needs a function `@memfit/gguf-meta` does not export.

### P0-67 — CLI shell: help per command, suggestions, `--offline` everywhere, `net log`

**Feature:** F16 · **Wave:** P0 · **Lane:** J · **Deps:** P0-38

overview §8 promises `--offline` for every command. Only `pull` has it.

- **Owns:** `apps/cli/src/{cli,main,command,version,index}.ts`;
  `apps/cli/src/commands/net*.ts`; `apps/cli/test/**`; `packages/net/**`;
  `docs/privacy.md` §3 and §4.
- **Reads:** `docs/architecture/overview.md` §8; `docs/privacy.md`;
  `packages/net/src/{client,log}.ts`.
- **Build:**
  - `memfit help <command>` prints that command's help. An unknown command names the
    nearest one. `memfit --version --json` adds Node, the platform and the contract
    versions.
  - `--offline` before the command name, or `MEMFIT_OFFLINE=1`, makes `@memfit/net` refuse
    every call of the process with the error `pull --offline` gives today.
  - `memfit net log [--tail <n>] [--json]` prints the call log as `docs/privacy.md` §4
    describes it.
- **AC:**
  1. `help bench` equals `bench --help`; `memfit bnch` suggests `bench` and exits 2.
  2. With `--offline` and with the variable a pull is refused before any connection, and
     the log gains no call.
  3. `net log` prints the calls of a temporary log; `--json` parses.
- **Stop if:** the switch needs a change in the frozen `net` contract.

### P0-68 — `memfit status` and `memfit clean`

**Feature:** F15, F19 · **Wave:** P0 · **Lane:** J · **Deps:** P0-38, P0-72

- **Owns:** `apps/cli/src/commands/{status,clean}*.ts`; `docs/privacy.md` §6.
- **Reads:** the exports of `@memfit/bench` (lock, ballast sweep), `@memfit/models` (store,
  pulls, garbage) and `@memfit/gateway` (token). P0-72 adds the reads that were missing:
  `findToken`, and the partial downloads with their pulls.
- **Build:**
  - `status [--json]`, read-only: who holds `bench.lock` and since when, orphaned ballast,
    pulls in progress and partial downloads, whether a gateway token exists and where, and
    the size of the store.
  - `clean [--dry-run]`: the orphan sweep of `bench` and the store's garbage collection as
    one command. It refuses while a live bench holds the lock.
  - `clean --all`: removes `~/.memfit` and the Keychain item after the user types the
    directory name, or with `--yes`. It refuses while a bench or a pull runs. An imported
    model is a link: the link goes, the file it points to stays.
- **AC:**
  1. `status` in a temporary home shows a held lock, an orphan and a partial download, and
     changes nothing.
  2. `clean --dry-run` lists and removes nothing; `clean` removes the orphan and the stale
     partial and refuses under a live lock.
  3. `clean --all` without the typed name removes nothing; with `--yes` the directory and
     the token are gone and the target of an import link is untouched.
- **Stop if:** a read it needs is not exported by its package.

### P0-69 — Documents in step

**Feature:** F11 · **Wave:** P0 · **Lane:** K · **Deps:** none

- **Owns:** `docs/method.md`; `docs/third-party.md` (new).
- **Reads:** `NOTICE`; ADR 0002 §3; ADR 0007; `scripts/check-licences.mjs`;
  `packages/bench/src/phases/cache/residency.ts`.
- **Build:**
  - `docs/third-party.md`, which `NOTICE` and ADR 0007 point to and which does not exist:
    every runtime and build dependency with its licence, the system tools memfit starts,
    and the statement that the repository holds no third-party source.
  - `docs/method.md` §2 names the report command as it exists (`memfit bench --report
    --k1`, not `memfit report --k1`).
  - `docs/method.md` §4: the meaning of `uncached` agrees with ADR 0002 §3 and with the
    code.
- **AC:**
  1. The gate is green, the documentation tests included.
  2. Every command the method names exists in `memfit --help` or `memfit bench --help`.
  3. The dependency list equals what the licence check reads.
- **Stop if:** ADR 0002 and the code disagree: report it. The ADR is the owner's.

### P0-70 — Round 4 close: method `bench/4`, report evidence, documents

**Feature:** F07, F11 · **Wave:** P0 · **Lane:** close · **Deps:** P0-43, P0-47, P0-49, P0-51, P0-52, P0-57, P0-63, P0-66, P0-67, P0-68, P0-69, P0-74

Runs alone, when every lane that writes `packages/bench` is idle.

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench*.ts`; contracts
  `bench-record.ts`; `docs/method.md`; `docs/architecture/data-contracts.md`;
  `docs/third-party.md`; `docs/privacy.md`.
- **Reads:** every story of the round; `docs/method.md` §8 and §12.
- **Build:**
  - The method version becomes `bench/4`.
  - `docs/method.md` describes what the round changed: reasoning tokens, the cache-reuse
    check, the prompts, the new workloads, Low Power Mode, available memory, other engines,
    the kernel peak, paging evidence, the enforcement rule, failure documents and the
    matrix order. §12 lists every provisional value of the round for X1. A dated list says
    what each method version changed.
  - The report gains one evidence block per row for the fields no lane shows: the estimate
    against the measured peak, the kernel peak against the sampled peak, paging evidence,
    the engine's counters and cached tokens, and the host facts.
  - Documents the round left behind, reported by its stories: the method says the thermal
    state is read about once a second (it is cached for 5 s since P0-45) and does not say
    that the sizing pass samples memory (P0-58); `docs/third-party.md` does not list the
    system tools the round started to call (`osascript` among them); `docs/privacy.md` does
    not list what the host report holds now.
  - The label `simulated-16GB` is set as method §8 defines it. Today nothing sets it.
  - "Open for W0-01b" in `data-contracts.md` lists every v0 field the round added, so that
    the freeze decides on each.
- **AC:**
  1. A FakeEngine record carries `bench/4`, and a strict comparison with a `bench/3` record
     is refused.
  2. The report of a FakeEngine run shows the evidence block; a record written before the
     round shows it empty and does not fail.
  3. An enforced 16 GB run on a larger machine in a fixture carries the label; other runs
     do not.
  4. The documentation tests pass, and every field the round added is named under "Open
     for W0-01b".
- **Stop if:** a story it depends on is not merged.

### P0-71 — K1 preparation on the Mac

**Feature:** X2 · **Wave:** P0 · **Lane:** owner · **Deps:** P0-70 · owner-run

Round 4 runs against fakes only. Before the K1 nights the owner checks on the Mac what it
could not.

- **Owns:** `recipes/*.json` (`versions` only); `docs/results/phase0/k1-preparation.md`.
- **Reads:** the P0-09 story; the stories P0-45, P0-48, P0-51, P0-52 and P0-59.
- **Build:**
  - The engines of the five recipes installed or built, with the owner's go (D4).
  - Per recipe one short `bench` on a small model the owner approves. It proves the pins of
    P0-52, and the recipe's range is then set to the version that ran.
  - The matrix files for the K1 nights, with their order, passes and `prefill-cold-4k`.
  - The checks that round 4 ran only against fakes: the `osascript` readings, the kernel
    peak, a real ballast under `hold`, the Keychain token.
- **AC:** the report holds, per recipe, the installed version, the range and the result of
  the short run, and per check pass or fail with the command.
- **Stop if:** a download or an install is not approved.

### P0-72 — Read-only lookups for `memfit status`

**Feature:** F15, F19 · **Wave:** P0 · **Lane:** H, I · **Deps:** P0-64, P0-65

Added on 2026-12-26, after P0-64 was built: P0-68 needs two reads that no package exports, and
would stop on them. The lock holder and the ballast orphans are exported by `@memfit/bench`
already.

- **Owns:** `packages/gateway/**`; `packages/models/**`.
- **Reads:** `packages/gateway/src/token.ts`;
  `packages/models/src/store/{partials,gc,index}.ts`; the P0-68 story.
- **Build:**
  - `@memfit/gateway` exports `findToken(options)`: where a gateway token exists. Keychain:
    `present`, `missing` or `unusable`; file: `present` or `missing`, with its path. It
    creates nothing and never returns the token value. Today the only lookup is
    `loadOrCreateToken`, which creates one.
  - `@memfit/models` exports what `status` needs about downloads: the partial downloads of a
    model root (model, bytes, age) and, for each, the live process that holds the pull, if
    there is one. `store/partials.ts` has the functions (`partialGroups`, `liveOwner`,
    `pullerOf`), and the package index does not export them. The story exports them, or one
    read-only summary built on them.
  - `pull`, `models`, `import` and the gateway behave as before.
- **AC:**
  1. `findToken` with a fake `security` reports the three Keychain states and both file
     states. No file and no Keychain item is created, and the result holds no token value.
  2. In a temporary model root with one live pull and one abandoned partial download, the
     exported read names both and tells them apart. Nothing on disk changes.
  3. The existing tests of both packages pass unchanged.
- **Out of scope:** the `status` and `clean` commands (P0-68).
- **Stop if:** a lookup needs a field in a frozen contract (`GatewayConfig`, `catalogue`).

### P0-73 — Gateway tests on a loaded host

**Feature:** F19 · **Wave:** P0 · **Lane:** H · **Deps:** P0-64, P0-72

Added on 2026-12-26, while the round was built: two merge gates failed in
`packages/gateway/test/proxy.test.ts` ("is not blamed for a client that does not read") on the
default 5 s test timeout, at a load average above 100, and passed on the second attempt with
no change. The packages whose tests start processes or sockets have a vitest configuration
that knows about load; `packages/gateway` has none.

- **Owns:** `packages/gateway/vitest.config.ts` (new).
- **Reads:** `packages/recipes/vitest.config.ts`.
- **Build:** the configuration of the other packages. On a host whose load average is above
  its core count the test and hook timeouts are 60 s and a failed test runs up to two more
  times. On a quiet host nothing changes.
- **AC:**
  1. The gateway tests pass with the configuration on a loaded host.
  2. On a quiet host the timeouts and the retry count are the defaults, as in the other
     packages.
- **Out of scope:** the tests and the gateway itself.

### P0-74 — Tests that fail only on a loaded host

**Feature:** F07 · **Wave:** P0 · **Lane:** D, E, F, G, H · **Deps:** P0-51, P0-52, P0-55, P0-61, P0-73

Added on 2026-12-27, while the round was built. Five merge gates in a row failed on a host
with a load average near 100 and 24 GB of swap in use. Each failed in a different test, and
none through the story it merged:

- `packages/bench/src/runner/matrix.test.ts`: five tests ran into the limit each one names
  (15 to 35 s). The SIGINT test also gives its child process 20 s.
- `packages/bench/src/phases/parity/parity.test.ts`: the reference history test ran into its
  20 s limit, and its two retries met the bench lock that the first attempt still held.
- `packages/recipes/test/launch.test.ts`: "waits through 503 until healthy" expects at least
  one 503. The fixture server is ready 300 ms after it starts, so a late first probe sees
  none.
- `research/k2-eval/src/run.test.ts`: the `beforeAll` hook ran into the 30 s it names.
- `packages/gateway/test/proxy.test.ts`: "is not blamed for a client that does not read"
  waits for 32 MiB in a helper with a bound of 5 s of real time. P0-73 widened the test
  timeout of the package and not this bound.

A limit that a test names replaces the wider one that the package's vitest configuration
gives on a loaded host.

- **Owns:** `packages/bench/src/runner/matrix.test.ts`;
  `packages/bench/src/phases/parity/parity.test.ts`;
  `packages/bench/src/phases/cache/enforcement-run.test.ts`;
  `packages/recipes/test/launch.test.ts`; `packages/recipes/test/fixtures/health-server.mjs`;
  `packages/gateway/test/proxy.test.ts`; `research/k2-eval/src/run.test.ts`;
  `research/k2-eval/src/fake-engine.test.ts`.
- **Reads:** `packages/bench/src/runner/runner.test.ts` (`RUN_TIMEOUT_MS`).
- **Build:**
  - In the three bench test files and the two of `research/k2-eval` every named limit below
    60 s is six times wider on a host whose load average is above its core count, as in the
    other runner tests. On a quiet host nothing changes.
  - The real-time bound of the `until` helper in the gateway proxy tests is 50 s on such a
    host and 5 s otherwise.
  - "is not blamed for a client that does not read" gave the answer 200 ms to fill the
    buffers before it let the gateway's idle time pass. On a loaded host the answer was not
    there yet, the gateway cut the connection as it should, and the test waited for an end
    that could not come. The test now waits until the head of the answer has reached the
    client, and then 5 s on such a host (200 ms otherwise).
  - The fixture server gets `--min-not-ready <n>`: it answers 503 at least that many times
    before it is ready. The 503 test asks for one.
- **AC:**
  1. The changed test files pass on a loaded host.
  2. On a quiet host every limit is the number it was.
  3. The 503 test sees a 503 however late the first probe comes.
- **Out of scope:** the code under test. Test files that a running session has changed
  (`apps/cli/src/commands/bench.test.ts`, `packages/bench/src/lock/lock.test.ts`,
  `packages/bench/src/phases/validity/validity.test.ts`) and the other runner tests with a
  30 s limit (`engine.test.ts`, `sizing.test.ts`, `journal.test.ts`): P0-62 widens the
  ones in its lane.
