# Data contracts

> All contracts live in `packages/contracts/src/<contract>.ts`, one file per contract, as zod
> schemas with inferred types. `packages/contracts/src/index.ts` re-exports every file and is
> created once, in P0-01, with all files listed. JSON Schemas are generated into
> `packages/contracts/schema/` by `pnpm -C packages/contracts build`.

## 1. Versioning

- Every persisted document has a `schema` field such as `"memfit.bench-record/1"`.
- **v0** contracts exist during Phase 0. Phase 0 stories may change the contract file they own
  (see the owner column). Rows written in Phase 0 carry `/0` and are never headlines.
- **v1** is frozen by W0-01. After the freeze, a breaking change needs a new major version, a
  migration in `contracts/src/migrate/`, and a dedicated serial story. Additive optional
  fields are a minor change and still go through a serial story, because the file is hot.
- Unknown fields are rejected (`.strict()`) in committed results and recipes, and ignored in
  engine responses.

## 2. Contracts

| Contract | File | Persisted | v0 owner | Used by |
|---|---|---|---|---|
| `MemorySample`, `MemorySeries` | `memory.ts` | inside BenchRecord | P0-02 | footprint, bench |
| `HostReport` | `host-report.ts` | inside BenchRecord, `doctor --json` | P0-02 | host-probe, bench, planner |
| `Recipe` | `recipe.ts` | `recipes/*.json` | P0-03 | recipes, bench |
| `BenchRecord` | `bench-record.ts` | `results/**.json` | P0-04 | bench, results, planner, site |
| `ValidityReport` | `validity.ts` | inside BenchRecord | P0-05 | bench |
| `CacheState`, `EnforcementReport` | `cache-state.ts` | inside BenchRecord | P0-06 | bench |
| `ParityReport` | `parity.ts` | inside BenchRecord | P0-07 | bench |
| `GgufSummary`, `MemoryBreakdown` | `gguf.ts` | no | W0-01 | gguf-meta, planner, models |
| `BudgetPlan`, `PlanOutcome` | `plan.ts` | `plan --json` | W0-01 | planner, supervisor, cli |
| `CatalogueEntry` | `catalogue.ts` | `catalogue/models.json` | W0-01 | models, planner |
| `LaunchSpec`, `Capabilities`, `EngineEvent`, `ExitClass` | `engine.ts` | no | W0-01 | engine-llama, engine-fake, supervisor |
| `EngineStats` | `stats.ts` | inside BenchRecord, plan-vs-actual | W0-01 | bench, supervisor |
| `GatewayConfig` | `gateway.ts` | `~/.memfit/config.json` | W0-01 | gateway, supervisor, connect |
| `AgentRecipe`, `ConnectRecord` | `connect.ts` | `~/.memfit/connect/*.json` | W0-01 | connect |
| `NetCall` | `net.ts` | `~/.memfit/logs/net.jsonl` | W0-01 | net |

## 3. Key shapes

Field lists are normative for v0 and the starting point for v1. Types are TypeScript
notation; all sizes are bytes, all durations milliseconds, all rates tokens per second.

### 3.1 `MemorySample` / `MemorySeries`

```ts
type MemorySample = {
  tMs: number;                       // since run start
  footprintBytes: number;            // summed phys_footprint of the engine process tree
  modelResidentBytes: number | null; // resident pages of the model file (vmtouch)
  swapUsedBytes: number | null;
  compressedBytes: number | null;
  pressure: "normal" | "warn" | "critical" | null;
};
type MemorySeries = {
  source: "footprint" | "top" | "rss-proxy";
  residency: "vmtouch" | "unknown";
  hz: number;                        // achieved, not requested
  samples: MemorySample[];
  peakCp6Bytes: number;              // max over samples of footprint + modelResident
  treeChanges?: number;              // changes of the process tree seen while polling
  startupCovered?: boolean;          // a sample before readiness on every launch
  quality?: {
    requestedHz: number;
    maxGapMs: number;                // longest gap between two samples
    missingSamples: number;          // polls that gave no sample
    polls: number;
    residentPolls: number;           // polls that gave a residency reading
    ballastVerified: boolean | null; // the wired ballast stayed wired; null without a ballast
  };
};
```

A reading that failed is `null`, never `0`. A sample with a `null` system reading makes the
run INVALID. The K1 report takes its memory verdict only from rows where `hz` is at least
10, `maxGapMs` is at most 200, `missingSamples` is 0, `startupCovered` is true and every poll
gave a residency reading.

### 3.2 `Recipe`

```ts
type Recipe = {
  schema: "memfit.recipe/0";
  id: string;                      // the file name without ".json", e.g. "llama-cpp-brew"
  engine: string; licence: string; homepage: string;
  install: { hint: string };       // shown, never executed
  versionProbe: { argv: string[]; pattern: string };   // regex with one capture group
  launch: { argv: string[]; env?: Record<string, string> };
                                   // ${model} ${port} ${ctx} ${capMib} ${threads} placeholders
  health: { path: string; readyStatus: number; timeoutMs: number };
  api: { kind: "openai-chat"; basePath: string; logprobs: boolean };
  metrics?: { path: string };
  versions: string;                // a range or a description, see below
  source: string[];                // public docs the recipe is based on (ADR 0007)
};
type VersionCheck = "in-range" | "out-of-range" | "unchecked";
```

`versions` is a range or a description. A range is one or more comparators separated by
single spaces, each `>=`, `>`, `<=`, `<` or `=` directly followed by `MAJOR.MINOR.PATCH`; all
of them must hold. Text that does not start with a comparator is a description, for example
a source build named by its pull request. The probed version against `versions` gives a
`VersionCheck`: `unchecked` for a description, for a probe that found no version and for a
version that is not `MAJOR.MINOR.PATCH`. The recipe check rejects a value that starts with a
comparator and does not parse. No argv or env value may contain command substitution.

### 3.3 `BenchRecord`

```ts
type BenchRecord = {
  schema: "memfit.bench-record/0";
  id: string;                      // see §4
  executionId?: string;            // UUID of this execution; repeats of one configuration differ
  configuration?: Configuration;   // what was measured, without when
  createdAt: string;               // ISO 8601
  command: string[];               // the argv that produced it, home directory shown as "~"
  host: HostReport;
  engine: { recipeId: string; version: string; versionCheck?: VersionCheck; argv: string[] };
  model: { file: string; sha256: string; sizeBytes: number; quant: string; arch: string };
  workload: { name: WorkloadName; promptSha256: string; maxTokens: number; repetitions: number;
              prompt?: { nominalCtx: number | null; target: number | null;
                         tokensMin: number | null; tokensMax: number | null } };
  cache: CacheState;               // cold | warm | uncached | reference
  enforcement: EnforcementReport;  // enforced N GB | unenforced, N GB free
  results: { median: number; min: number; max: number; spreadPct: number; unit: "tok/s" | "ms";
             perRep: number[] };
  latency?: { ttftMs: { p50: number | null; p90: number | null; p95: number | null };
              interTokenMedianMs: number | null; sustainedDropPct: number | null;
              usableAnswerMedianMs: number };
  timing: { engineStartMs: number; workloadMs: number; sizingMs?: number;
            coldTrials?: { cache: CacheState; enforcement: EnforcementReport;
                           engineStartMs: number; loadMs: number | null;
                           prefillMs: number | null; ttftMs: number }[] };
  memory: MemorySeries;
  parity?: ParityReport;
  validity: ValidityReport;        // valid | INVALID + reasons
  labels: Label[];                 // "enforced" | "unenforced" | "rss-proxy" | "residency-unknown"
                                   // | "simulated-16GB" | "community" | "phase0"
  hash: string;                    // see §4
};
type WorkloadName =
  | "decode-8k" | "decode-32k" | "prefill-cold-12k" | "ttft-warm-16k" | "sustained";
type Configuration = {
  id: string;                      // sha256 of the canonical configuration without `id`
  method: string;                  // "bench/3": the version of the measurement method
  machineSha256: string;           // chip, cores, memory, wire limit and macOS; no host name
  recipeId: string; version: string;
  recipeSha256: string | null; executableSha256: string | null;
  scripts: string[];               // sha256 of every script file the launch argv names
  modelSha256: string; tokenizerSha256: string;
  ctx: number; batch: string; microbatch: string; kvK: string; kvV: string; offload: string;
  cache: "warm" | "cold" | "reference" | "uncached";
  capMib: number | null; enforcedGb: number | null;
  workload: WorkloadName; maxTokens: number; repetitions: number; parity: boolean;
  promptSha256: string;
  promptTarget?: number | null;    // reported prompt tokens the workload aims at
};
```

- `engine.version` is `unknown` when the probe found none. An `out-of-range` `versionCheck`
  makes the record INVALID.
- `workload.prompt`: a sized workload names a nominal context; its `target` is that context
  minus `maxTokens` minus the template reserve. `tokensMin` and `tokensMax` are the smallest
  and largest prompt count the measured requests reported. `sustained` has no target.
- `timing.sizingMs` is the sizing pass of the session: engine start, requests and stop.
  `timing.coldTrials` has one entry per request of a cold workload, each with the cache
  state and enforcement of its own engine start.
- `batch`, `microbatch`, `kvK`, `kvV` and `offload` are read from the launch argv;
  `engine-default` when the argv does not set them.
- Every record written in Phase 0 carries the label `phase0`.

### 3.4 `ValidityReport`, `CacheState`, `ParityReport`

```ts
type ValidityReport = {
  status: "valid" | "INVALID";
  reasons: string[];               // "on battery", "thermal: serious", "swap delta 312 MiB", ...
  preflight: { acPower: boolean; thermal: string; freeBytes: number; swapStartBytes: number;
               settleMs: number; loadAvg1: number };
  inRun: { thermalWorst: string; thermalSamples: number };   // thermal state during the run
  aa?: { spreadPct: number; boundPct: number };   // A/A calibration of this session
  canary?: { recipeId: string; deltaPct: number }; // canary engine vs its reference row
};
type CacheState = { state: "cold" | "warm" | "uncached" | "reference";
                    residencyBeforePct: number | null; method: "vmtouch-e" | "purge" | "none" };
type EnforcementReport =
  | { mode: "enforced"; capBytes: number; ballastBytes: number; wiredVerified: boolean }
  | { mode: "unenforced"; freeBytes: number };
type ParityReport = {
  mode: "bit-exact" | "tolerance";
  referenceRecordId: string;       // the engine's own fully resident run; "self" in that run
  agreementTokens: number;         // length of the identical prefix
  top1AgreementPct: number;
  klMean?: number; pplDeltaPct?: number;   // only where logprobs exist; absent otherwise
  aaBoundPct: number;              // A/A distance of the reference against itself
  pass: boolean;
};
```

An INVALID report has at least one reason and a valid one has none. `settleMs` is the wait
for the host to settle before the workload.

### 3.5 `HostReport`

```ts
type HostReport = {
  schema: "memfit.host-report/0";
  chip: string; cores: { perf: number; eff: number; gpu: number | null };
  memBytes: number; wireLimitBytes: number; swapUsedBytes: number;
  macos: string; power: "ac" | "battery"; thermal: string;
  diskFreeBytes: number;           // volume of ~/.memfit/models
  macClass: string;                // e.g. "M5-24GB", the key results are grouped by
  engines: { recipeId: string; version: string | null; path: string | null }[];
  tools: { footprint: boolean; vmtouch: string | null; llamaServer: string | null };
};
```

### 3.6 `BudgetPlan` / `PlanOutcome` (frozen in W0-01)

```ts
type PlanOutcome =
  | { kind: "measured"; recordIds: string[] }
  | { kind: "interpolated"; between: [string, string] }  // same engine, model, Mac class
  | { kind: "no-data"; breakdown: MemoryBreakdown; benchCommand: string[] };
type BudgetPlan = {
  schema: "memfit.plan/1";
  input: { memBytes: number; macClass: string; modelId: string; ctx: number; goal: "coding" };
  candidates: { recipeId: string; modelId: string; ctx: number; capMib?: number;
                expectedDecode: number | null; expectedCp6Bytes: number | null;
                outcome: PlanOutcome; command: string[] }[];   // ranked, best first
  refusal?: string;                // why nothing fits
  rule: string;                    // ranking-rule version, ADR 0003
};
```

### 3.7 Engine contracts

`LaunchSpec`, `Capabilities`, `EngineEvent`, `ExitClass` and `EngineStats` are specified in
[engine-contract.md](engine-contract.md).

## 4. Canonical JSON and hashing

- Canonical form: object keys sorted by UTF-16 code unit, no insignificant whitespace,
  numbers as JavaScript prints them, strings escaped as `JSON.stringify` does, UTF-8 when
  hashed. A property whose value is `undefined` is left out. A value with no unambiguous
  JSON form is an error: a non-finite number, a bigint, a function, a symbol, `undefined`
  inside an array, a non-plain object, a cycle.
- `id` = sha256 of the canonical record without `id`, `hash` and `createdAt`. Two executions
  of one configuration still differ, because `executionId` is covered.
- `hash` = sha256 of the canonical record without `hash`. It covers `id` and `createdAt`.
- `configuration.id` = sha256 of the canonical configuration without its own `id`. Parsing a
  record recomputes it and rejects a mismatch.
- Every reader in `bench` recomputes `id` and `hash` of a row before it uses it: the report,
  the dry run and the canary reference of a matrix.
- The helper lives in `contracts/src/canonical.ts` (owned by P0-01) and is the only
  implementation.

### Open for W0-01b

Points where the v0 code differs from the first design. The text above describes the code;
the v1 freeze decides each of them.

1. `id` leaves out `createdAt` as well as `id` and `hash`.
2. The system readings of a `MemorySample` may be `null`.
3. Fields added after the first Phase 0 records are optional, so older rows still parse:
   `executionId`, `configuration`, `engine.versionCheck`, `workload.prompt`, `latency`,
   `timing.sizingMs`, `timing.coldTrials`, and `treeChanges`, `startupCovered` and `quality`
   of the memory series. v1 decides which of them become required.
4. `configuration.method` is a free string and `tokenizerSha256` equals `modelSha256`,
   because the GGUF embeds the tokenizer.
5. The thresholds that decide validity live in the bench code, not in a contract.
6. A recipe's `versions` may be a description that no code checks.
7. The results checker is a skeleton until W1-10 and recomputes nothing yet.
