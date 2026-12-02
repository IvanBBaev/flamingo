# Architecture overview

> Concept: [improvement-analysis.md](../analysis/improvement-analysis.md) (concept v2).
> Features: [mvp-features.md](../analysis/mvp-features.md). Decisions: [adr/](adr/).
> Name `memfit` (D3, decided 2026-11-29 in W0-02). Package scope `@memfit/*`, binary `memfit`.

## 1. What the system is

`memfit` is a TypeScript command-line tool for Apple-silicon Macs. It contains no inference
engine and no native code ([ADR 0001](adr/0001-no-engine-code.md)). It does three things:

| Layer | Commands | Built when |
|---|---|---|
| Measure | `bench`, `bench --enforced`, `doctor` | Phase 0 (L0), hardened for launch (L1) |
| Advise | `plan --mem N`, `models pull / import / ls / rm / gc` | Public launch (L1) |
| Run | `run`, `serve`, `connect <agent>`, `connect --undo` | Only after K2 passes (L2) |

Every engine is an external process. `bench` drives any engine through a declarative recipe
over HTTP ([ADR 0008](adr/0008-recipes-as-data.md)). `run` supervises exactly one engine, stock
`llama-server` from Homebrew ([ADR 0006](adr/0006-subprocess-not-libllama.md)).

## 2. Process model

### 2.1 `bench`

```text
memfit bench ──spawn──▶ engine process (from recipe argv)      model.gguf (shared, read-only)
   │                       ▲  HTTP (OpenAI-compatible)               ▲
   │                       │                                          │
   ├── workload driver ────┘                                          │
   ├── sampler ──spawn──▶ /usr/bin/footprint --sample 0.1 -j  (process tree)
   │            ──spawn──▶ vmtouch <model.gguf>                (resident pages)
   │            ──spawn──▶ memory_pressure -Q, sysctl, vm_stat (pressure, swap, compressor)
   ├── cache-state prep ─▶ vmtouch -e <model.gguf>             (cold)
   ├── ballast (--enforced) ─spawn─▶ llama-server --mlock <filler.gguf> (wired)
   └── writes ─▶ results/local/<record-id>.json  (BenchRecord, hashed)
```

- One run at a time per machine, held by `~/.memfit/bench.lock`
  ([ADR 0002](adr/0002-memory-metric.md)).
- The sampler and the workload driver are separate child processes or timers. A slow sampler
  never delays token reads.
- Nothing runs as root. A cold state that needs `sudo purge` asks the user to run it.

### 2.2 `run` / `serve` (L2)

```text
agent / IDE ──HTTP──▶ gateway (127.0.0.1:<port>, token, Host/Origin allow-list)
                         │  streaming proxy, no inference logic
                         ▼
                 UNIX socket in ~/.memfit/run/<id>/ (0700)   [fallback: loopback + per-run --api-key]
                         ▼
                 llama-server (stock, brew) ◀── supervisor: LaunchSpec from plan, events,
                                                 restart policy, pressure watch, slot save/restore
```

- The gateway is the only listener reachable by other processes
  ([ADR 0004](adr/0004-local-listener-security.md)).
- The supervisor owns the engine's lifecycle and is the only code that knows `llama-server`
  flags ([engine-contract.md](engine-contract.md)).

### 2.3 `plan`

`plan` is a pure function: committed rows + GGUF metadata + host report + budget → one of three
outcomes ([ADR 0003](adr/0003-neutral-ranking-rule.md)). It never starts an engine and never
touches the network.

## 3. Packages and dependency graph

pnpm workspace, ESM only, TypeScript `strict`, Node ≥ 22. All workspace packages are
`private: true`; nothing is published to npm. The CLI is bundled by esbuild into one file for
the Homebrew formula ([ADR 0005](adr/0005-distribution.md)).

| Package | Purpose | Features | Workspace deps |
|---|---|---|---|
| `packages/contracts` | Types and zod schemas, one file per contract; JSON Schema export | all | — |
| `packages/host-probe` | Chip, RAM, swap, disk, wire limit, Metal, installed engines | F08 | contracts |
| `packages/footprint` | CP6 sampler: `footprint`, `vmtouch`, pressure, fallbacks | F01 | contracts |
| `packages/recipes` | Load and validate recipes; generic launch, health wait, version probe | F06 | contracts |
| `packages/engine-fake` | OpenAI-compatible fake engine with scripted rates and failures | F18 | contracts |
| `packages/bench` | Workloads, runner, validity, cache states, ballast, parity, record writer | F02–F05, F07 | contracts, footprint, host-probe, recipes |
| `packages/gguf-meta` | Bounds-checked GGUF header and tensor-index reader; memory breakdown | F12 | contracts |
| `packages/results` | Load, validate and hash committed rows; checker used by CI | F09 | contracts |
| `packages/planner` | Deterministic ranking rule | F13 | contracts, gguf-meta, results |
| `packages/net` | The only module that opens outbound connections; `--offline`; call log | F16 | contracts |
| `packages/models` | Catalogue, verified pull, store, import by link, free-space guard | F14, F15 | contracts, net, gguf-meta |
| `packages/engine-llama` | `llama-server` probe, capabilities, LaunchSpec → argv, exit classes | F18 | contracts |
| `packages/gateway` | Loopback listener, auth, allow-lists, streaming proxy | F19 | contracts |
| `packages/supervisor` | Lifecycle, restart, pressure shrink, slot save / restore, plan-vs-actual | F19 | contracts, engine-llama, gateway, planner, models |
| `packages/connect` | Agent recipes, dry-run diff, backup, atomic write, undo | F20 | contracts |
| `research/k2-eval` | K2 harness and task set; not bundled, not shipped | X4 | contracts |
| `apps/cli` | `memfit` binary: command registry, argument parsing, output | all | all packages |
| `apps/site` | Static results page generated from `results/` | F10 | contracts, results |

Rules:

1. A package imports another only through its `src/index.ts`, and only along the graph above.
   ESLint enforces the graph (`import/no-restricted-paths` or an equivalent boundary rule).
2. `contracts` has no runtime logic beyond schemas and pure helpers.
3. Only `net` may open an outbound (non-loopback) connection. A lint rule bans `fetch`,
   `node:http(s).request` and `node:net.connect` to non-loopback hosts elsewhere; tests in
   `net` assert the allow-list.
4. Only these packages may spawn processes, always with an argv array, never a shell string:
   `footprint`, `host-probe`, `recipes`, `engine-llama`, `supervisor` and `bench` (engines and
   measurement tools); `gateway` and `connect`, only for the macOS `security` CLI that stores
   the token in the Keychain ([ADR 0004](adr/0004-local-listener-security.md)); and
   `research/k2-eval` (its arms and the task tests). ESLint enforces the list; which binary a
   package starts is a review rule.

## 4. Repository layout

```text
apps/cli/                 memfit binary (src/commands/<cmd>.ts, src/registry.ts)
apps/site/                static results page
packages/<name>/          see §3; each has src/, test/, package.json, tsconfig.json
research/k2-eval/         K2 harness + tasks (private)
recipes/<engine>.json     engine recipes (data)
catalogue/models.json     curated model catalogue (data)
results/rows/<mac-class>/<record-id>.json   committed bench rows
results/local/            local runs (git-ignored)
docs/architecture/        this folder
docs/method.md            method and dispute document (F11)
docs/decisions/           K1 / K2 gate decision records
docs/results/phase0/      Phase 0 experiment reports
scripts/gate.sh           the per-merge gate
packaging/homebrew/       formula template and release scripts
.github/workflows/        ci.yml, results.yml, nightly-compat.yml, release.yml, pages.yml
```

User data lives in `~/.memfit/` (`models/`, `run/`, `bench.lock`, `config.json`, `logs/`).
Directories are created `0700`, secrets `0600`.

## 5. Tech stack

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node ≥ 22 (brew `node`) | Owner's stack; `parseArgs` and `fetch` are built in |
| Language | TypeScript strict, ESM, `NodeNext` | — |
| Package manager | pnpm 10 workspaces via corepack | Strict hoisting keeps the graph honest |
| Runtime dependencies | `zod` only | Small attack and licence surface; everything else is `node:` |
| Tests | vitest | — |
| Lint / format | ESLint (typescript-eslint, boundaries) + Prettier | — |
| Bundle | esbuild → `dist/memfit.mjs` | Pure-JS formula ([ADR 0005](adr/0005-distribution.md)) |
| CLI parsing | `node:util.parseArgs` | No dependency |

New runtime dependencies need an ADR. New dev dependencies are a hot-file change
([ADR 0009](adr/0009-parallel-build-protocol.md)).

## 6. The gate

`pnpm gate` runs `scripts/gate.sh`. It is the merge gate for every story and must pass on a
hosted runner with no Metal and no model files:

1. `pnpm install --frozen-lockfile`
2. `pnpm -r typecheck`
3. `pnpm lint` (includes the package-graph and network-boundary rules)
4. `pnpm -r test` (FakeEngine stands in for every engine)
5. `pnpm -r build` and an esbuild bundle smoke test (`node dist/memfit.mjs --version`)
6. `node scripts/check-results.mjs` (schema, hash, labels of every committed row)
7. `node scripts/check-recipes.mjs` (schema of every recipe and the catalogue)

Measurements on Metal are never part of the gate. They run locally, serially, under
`bench.lock`, and only with the owner's go-ahead (D4).

## 7. Data flow at a glance

```text
recipes/*.json ─┐
models (GGUF) ──┼─▶ bench ─▶ BenchRecord ─▶ results/rows ─▶ results checker ─▶ site
host-probe ─────┘                                  │
                                                   ▼
GGUF metadata ─▶ gguf-meta ─▶ planner ◀── HostReport, --mem N ─▶ BudgetPlan
                                                   │ (L2)
                                                   ▼
                                       supervisor ─▶ LaunchSpec ─▶ llama-server
                                                   ▲
                                       gateway ◀── agents (connect)
```

Contracts for every arrow are in [data-contracts.md](data-contracts.md) and
[engine-contract.md](engine-contract.md).

## 8. Cross-cutting rules

- **Privacy** ([F16](../analysis/mvp-features.md)): no telemetry; prompts and completions are
  never logged; routing traces never leave the machine; `--offline` makes every `net` call
  fail closed.
- **Licences** ([ADR 0007](adr/0007-licence-and-reuse.md)): no competitor source in the working
  tree; recipes cite public documentation only.
- **Errors**: every command exits with a documented code; a refusal (plan "no data", version
  outside the range, free-space guard) is exit 2 with a reason, never a stack trace.
- **Determinism**: `plan`, the results checker and the site generator are pure and
  snapshot-tested.
