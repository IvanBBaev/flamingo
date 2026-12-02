# Roadmap — `memfit` v0.1.0 and the post-launch track

> **TL;DR.** 28 stories lead to the v0.1.0 launch (public `bench` + `plan`, 184 Opus 5.5
> hours) and 7 more form the post-launch track (`run` / `serve` / `connect`, gated by K2).
> One serial skeleton story (P0-01) pre-creates every shared file, so up to four sessions can
> then work in parallel without touching the same file. Measurements on the Mac are serial
> and need the owner's go-ahead (D4). The critical path is about 79 h plus machine time.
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
| Release target | `v0.1.0 — public bench + plan launch` (current version: none, pre-code) |
| Progress | **39.1 %** — 72 h of 184 h earned |
| Remaining | **112 h** Opus 5.5 (108 h agent-ready once dependencies clear, 4 h blocked on the owner) |
| Blocked by | launch go-ahead (W2-02); P0-08 / P0-09 need the owner at the Mac (D4 given for X1–X3) |
| Calibration | Estimates from [mvp-features.md §2](mvp-features.md) (per-feature Opus 5.5 h); P0-01 (8 h) is done, its actual time was not measured (two sessions); P0-03 (8 h) took about 9 minutes, P0-02 (12 h) about 14 minutes and P0-04 (17 h) about 23 minutes of one session each, so agent-only stories run roughly 30 to 50 times faster than estimated; the estimates are kept as relative weights, because rescaling only the open rows would lift the percentage with no work done; P0-08, P0-09 and W2-02 are bound by machine and owner time, not by agent speed |
| Updated | 2026-12-02 at `8918d95` |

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
| P0-09 | X2 K1 engine gate + X3 parity runs (12–16 machine h) | mvp-features §3 X2, X3 | `open` | 7 | P0-07, P0-08 |
| P0-15 | K1 decision record | joint session K1 | `open` | 2 | P0-09 |
| P0-16 | X6 upstream report draft (local-only) | mvp-features §3 X6 | `open` | 1 | P0-09 |
| W0-02 | Owner: accept ADRs, choose the name (D3), confirm the licence; rename if needed | ADR 0001–0009 | done | 1 | — |
| W0-01 | Contracts v1 freeze | data-contracts §1 | `open` | 6 | P0-15, W0-02 |
| W1-01 | Bench migration to contracts v1 | data-contracts §1 | `open` | 4 | W0-01 |
| W1-02 | `engine-llama` + FakeEngine lifecycle (F18) | mvp-features F18 | `open` | 10 | W0-01 |
| W1-03 | `doctor` (F08) | mvp-features F08 | `open` | 3 | W0-01 |
| W1-04 | `gguf-meta` reader (F12) | mvp-features F12 | `open` | 6 | W0-01 |
| W1-05 | `plan --mem N` (F13) | mvp-features F13 | `open` | 10 | W1-04, W1-10 |
| W1-06 | Gateway (F19 part 1) | mvp-features F19 | `open` | 8 | W0-01 |
| W1-07 | `net` module and privacy baseline (F16) | mvp-features F16 | `open` | 3 | W0-01 |
| W1-08 | Catalogue and verified pull (F14) | mvp-features F14 | `open` | 8 | W1-07 |
| W1-09 | Model store and import (F15) | mvp-features F15 | `open` | 6 | W1-08 |
| W1-10 | Results repository and checker (F09) | mvp-features F09 | `open` | 6 | W0-01 |
| W1-11 | Results site (F10) | mvp-features F10 | `open` | 10 | W1-10 |
| W1-12 | Method and dispute document (F11) | mvp-features F11 | `open` | 4 | W0-01 |
| W1-13 | Nightly engine compatibility job | ADR 0005 §3 | `open` | 3 | W1-02 |
| W2-01 | Homebrew tap and release pipeline (F17) | mvp-features F17 | `open` | 8 | W1-01, W1-03, W1-05, W1-08, W1-09 |
| W2-02 | Launch measurements and results page go-live | joint session launch gate | `blocked-owner` | 4 | W2-01, W1-11, W1-12 |

### History
- 2026-11-28 `a5b007f` — 0 %, 184 h left (first run; 28 items from mvp-features.md and the architecture docs; post-launch track kept outside the release table)
- 2026-11-29 `4bd5aac` — 0.5 %, 183 h left (+0.5 pp; W0-02 done: ADRs accepted, D3 = memfit, Apache-2.0; D4 given for X1–X3, so P0-08 / P0-09 open; P0-01 in progress in another session)
- 2026-12-02 `de96538` — 4.9 %, 175 h left (+4.4 pp; P0-01 done: skeleton merged, gate green on a clean export of the tree; P0-02, P0-03, P0-04 and post-launch P0-12 are unblocked)
- 2026-12-02 `b4ec5a7` — 9.2 %, 167 h left (+4.3 pp; P0-03 done: recipes package and the first five recipes merged, gate green with 85 tests; no re-estimates)
- 2026-12-02 `2c26f88` — 15.8 %, 155 h left (+6.6 pp; P0-02 done: footprint sampler and host-probe hardware / memory subset merged, gate green, real-tool check within 0.7 % of `footprint <pid>`; no re-estimates)
- 2026-12-02 `dcfacb8` — 25 %, 138 h left (+9.2 pp; P0-04 done: bench runner, sealed bench record and minimal FakeEngine merged, gate green with 178 tests, medians within about 2 % of FakeEngine's scripted rates; P0-05, P0-06, P0-07 and P0-11 are unblocked; no re-estimates: the three timed stories ran 30 to 50 times under their estimates, which stay as relative weights)
- 2026-12-02 `8918d95` — 39.1 %, 112 h left (+14.1 pp; P0-05, P0-06 and P0-07 done: run validity with `bench.lock` and the real sampler, cache states with the `--enforced` ballast, and the parity column are merged, gate green with 450 tests; the cache and ballast paths ran only against fakes, real `vmtouch` and `llama-server --mlock` are first exercised in P0-08; post-launch P0-11 is merged too, outside this table; next are the owner-run P0-08 and P0-09; no re-estimates)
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

**Conditional (not rows yet):**

- **X5 trace replay** (4 machine h, ~4 Opus h). Added as row `P0-14`, depending on P0-09, only
  if K1 fails for every stock engine. It feeds CP2 criterion 2
  ([ADR 0001](../architecture/adr/0001-no-engine-code.md)).
- **K1 says stop** (P0-15): the owner removes the Wave 1 / Wave 2 rows or rewrites the
  release target; sessions never do this on their own.
- **K2 fails** (P0-17): W2-03 and W2-04 are removed with a History note; v0.1.0 is unaffected.

## 2. Waves and concurrency

At most **four** sessions at once. Measurement stories run one at a time, under
`~/.memfit/bench.lock`, with the owner present.

| Step | Sessions in parallel | Notes |
|---|---|---|
| 1 | P0-01 | Alone. Everything else waits for it. |
| 2 | P0-02 · P0-03 · P0-04 · P0-12 | Four independent lanes. |
| 3 | P0-05 · P0-06 · P0-07 · P0-11 | Each owns one bench phase directory. |
| 4 | Owner: P0-08 → P0-09 (W0-02 at any time) | Serial on the Mac; needs D4. |
| 5 | P0-15 · P0-16 | Short; can share a step. |
| 6 | W0-01 | Alone (edits the contracts index, a hot file). |
| 7 | W1-01 · W1-02 · W1-04 · W1-10 | |
| 8 | W1-03 · W1-06 · W1-07 · W1-12 | |
| 9 | W1-05 · W1-08 · W1-11 · W1-13 | |
| 10 | W1-09 | Remaining lanes free for post-launch P0-13 / P0-17. |
| 11 | W2-01 → W2-02 | W2-02 is owner-led. |

**Critical path (≈ 79 h + machine time):**
P0-01 (8) → P0-04 (17) → P0-05 / P0-06 (8) → P0-08 (3) → P0-09 (7, + 12–16 machine h) →
P0-15 (2) → W0-01 (6) → W1-04 (6) → W1-05 (10) → W2-01 (8) → W2-02 (4).

The long pole is not code: it is D4 and the machine hours of P0-09. Until the owner gives D4,
only steps 1–3 and the post-launch harness stories can move.

## 3. Ownership and hot files

**Hot files** — only P0-01, W0-01 and W0-02 edit them. Anyone else stops and reports:

- root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`,
  `eslint.config.mjs`, `.prettierrc`, `.gitignore`;
- `.github/workflows/*` (P0-01 writes them complete; each job only calls a script);
- `scripts/gate.sh`;
- `apps/cli/src/registry.ts`, `packages/contracts/src/index.ts`;
- every `packages/*/package.json` and `apps/*/package.json` (dependencies are fixed by P0-01).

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
| W0-02 | ADR status lines; name change across the repo if D3 ≠ `memfit`; `LICENSE` if the licence changes |
| W0-01 | `packages/contracts/**` (all files); hot files if a dependency is missing |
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
| W2-01 | `packaging/homebrew/**`; `README.md`; `SECURITY.md`; `CHANGELOG.md` |
| W2-02 | `results/rows/**` (launch rows); `docs/results/launch.md` |
| P0-11 | `research/k2-eval/src/**` |
| P0-12 | `research/k2-eval/tasks/**` |
| P0-13 | `docs/results/phase0/x4-k2.md` |
| P0-17 | `docs/decisions/k2.md` |
| W2-03 | `packages/supervisor/**`; `apps/cli/src/commands/{run,serve}.ts` |
| W2-04 | `packages/connect/**`; `apps/cli/src/commands/connect.ts` |
| W2-05 | `docs/decisions/k3.md` |

Stories that share a package (P0-02 / W1-03, P0-04..P0-07 / W1-01, P0-04 / W1-02,
W1-08 / W1-09) are ordered by dependencies or split by subdirectory, so no two parallel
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
    `.env.example`. `LICENSE` (Apache-2.0, confirmed in W0-02) and `NOTICE`.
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

**Feature:** X2, X3 · **Wave:** P0 · **Est:** 7 h + 12–16 machine h · **Deps:** P0-07, P0-08 · owner-run

- **Owns:** `docs/results/phase0/{x2-k1,x3-parity}.md`; `results/rows/**` (labelled `phase0`).
- **Reads:** joint-session K1 definition; mvp-features §3.
- **Build:** the five recipes, Qwen3.6-35B-A3B UD-Q4_K_M, 12 GB background load, cap ≤ 8.0 GiB,
  8K / 32K decode, cold 12k prefill, parity; two days.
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

### W0-02 — Owner acceptance: ADRs, name, licence

**Feature:** — · **Wave:** W0 · **Est:** 1 h · **Deps:** — · owner decision

- **Owns:** ADR status lines; repo-wide rename if D3 ≠ `memfit`; `LICENSE`.
- **Reads:** all ADRs; synthesis D1–D8.
- **Build:** set each ADR to Accepted / Amended; if renamed, rename scope, binary, paths and
  docs in one commit.
- **AC:** no ADR remains Proposed; `pnpm gate` green after a rename.
- **Stop if:** an ADR is rejected: the dependent stories wait for a new ADR.

### W0-01 — Contracts v1 freeze

**Feature:** all · **Wave:** W0 · **Est:** 6 h · **Deps:** P0-15, W0-02

- **Owns:** `packages/contracts/**`; hot files only if a dependency is missing.
- **Reads:** data-contracts (all); engine-contract §2–§5; the Phase 0 reports.
- **Build:** v1 of every contract (the v0 ones plus `gguf`, `plan`, `catalogue`, `engine`,
  `stats`, `gateway`, `connect`, `net`), `.strict()` for committed data, JSON Schema export,
  fixtures per contract, a v0 → v1 reader for `phase0` rows.
- **AC:**
  1. Every contract has a valid and an invalid fixture test.
  2. All `phase0` rows parse through the v0 → v1 reader and keep their label.
  3. data-contracts.md marks v1 as frozen.
- **Stop if:** K1 demands a contract change that conflicts with an ADR.

### W1-01 — Bench migration to contracts v1

**Feature:** F02–F07 · **Wave:** W1 · **Est:** 4 h · **Deps:** W0-01

- **Owns:** `packages/bench/**`; `apps/cli/src/commands/bench.ts`.
- **Reads:** data-contracts v1.
- **Build:** emit v1 records; drop the `phase0` label for new rows.
- **AC:** bench on FakeEngine emits a v1 record that `check-results` accepts.
- **Stop if:** —

### W1-02 — `engine-llama` and FakeEngine lifecycle

**Feature:** F18 · **Wave:** W1 · **Est:** 10 h · **Deps:** W0-01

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

**Feature:** F08 · **Wave:** W1 · **Est:** 3 h · **Deps:** W0-01

- **Owns:** `packages/host-probe/src/{engines,doctor}/**`, `packages/host-probe/src/index.ts`; `apps/cli/src/commands/doctor.ts`.
- **Reads:** mvp-features F08.
- **Build:** installed engines and versions (from recipes' probes), data locations and modes,
  configured bind address and auth state; human and `--json` output.
- **AC:** `doctor --json` validates against `HostReport` v1; wrong directory modes are flagged.
- **Stop if:** —

### W1-04 — `gguf-meta` reader

**Feature:** F12 · **Wave:** W1 · **Est:** 6 h · **Deps:** W0-01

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

**Feature:** F19 part 1 · **Wave:** W1 · **Est:** 8 h · **Deps:** W0-01

- **Owns:** `packages/gateway/**`.
- **Reads:** [ADR 0004](../architecture/adr/0004-local-listener-security.md).
- **Build:** `127.0.0.1`-only listener, bearer token (Keychain via `security` CLI, else a
  `0600` file), Host and Origin allow-lists, no CORS by default, streaming proxy to a UNIX
  socket or loopback upstream, size and stream caps; no prompt logging.
- **AC:** the ADR 0004 test list passes (missing / wrong token, foreign Host, foreign Origin,
  rebinding Host, oversized request, socket and directory modes), against FakeEngine.
- **Stop if:** —

### W1-07 — `net` module and privacy baseline

**Feature:** F16 · **Wave:** W1 · **Est:** 3 h · **Deps:** W0-01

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

**Feature:** F09 · **Wave:** W1 · **Est:** 6 h · **Deps:** W0-01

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

**Feature:** F11 · **Wave:** W1 · **Est:** 4 h · **Deps:** W0-01

- **Owns:** `docs/method.md`.
- **Reads:** ADR 0002, 0003, 0008.
- **Build:** definitions (CP6, cache states, parity modes), vendor-recommended flags, the
  ranking rule, correction by recipe pull request.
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

### W2-01 — Homebrew tap and release pipeline

**Feature:** F17 · **Wave:** W2 · **Est:** 8 h · **Deps:** W1-01, W1-03, W1-05, W1-08, W1-09

- **Owns:** `packaging/homebrew/**`; `README.md`; `SECURITY.md`; `CHANGELOG.md`.
- **Reads:** [ADR 0005](../architecture/adr/0005-distribution.md).
- **Build:** formula template (`depends_on "node"`, `"llama.cpp"`, recommended `vmtouch`),
  `release.mjs` (bundle, sha256, release notes, tap bump PR body), install docs in README,
  `SECURITY.md` with the 72 h rule.
- **AC:** `brew install --build-from-source` of the generated formula against a local tap
  works on the owner's Mac (owner check); `release.mjs --dry-run` is tested.
- **Stop if:** a release would need a token in the repo (secrets live in GitHub Secrets only).

### W2-02 — Launch measurements and results page go-live

**Feature:** launch gate · **Wave:** W2 · **Est:** 4 h · **Deps:** W2-01, W1-11, W1-12 · owner-led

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
