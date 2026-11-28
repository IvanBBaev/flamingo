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
  tMs: number;                     // since run start
  footprintBytes: number;          // summed phys_footprint of the engine process tree
  modelResidentBytes: number | null; // resident pages of the model file (vmtouch)
  swapUsedBytes: number;
  compressedBytes: number;
  pressure: "normal" | "warn" | "critical";
};
type MemorySeries = {
  source: "footprint" | "top" | "rss-proxy";
  residency: "vmtouch" | "unknown";
  hz: number;                      // achieved, not requested
  samples: MemorySample[];
  peakCp6Bytes: number;            // max over samples of footprint + modelResident
};
```

### 3.2 `Recipe`

```ts
type Recipe = {
  schema: "memfit.recipe/0";
  id: string;                      // "llama-cpp-brew", "llama-cpp-pr33248", ...
  engine: string; licence: string; homepage: string;
  install: { hint: string };       // shown, never executed
  versionProbe: { argv: string[]; pattern: string };   // regex with one capture group
  launch: { argv: string[]; env?: Record<string, string> }; // ${model} ${port} ${ctx} ${capMib} placeholders
  health: { path: string; readyStatus: number; timeoutMs: number };
  api: { kind: "openai-chat"; basePath: string; logprobs: boolean };
  metrics?: { path: string };
  versions: string;                // semver-ish range or build range this recipe is valid for
  source: string[];                // public docs the recipe is based on (ADR 0007)
};
```

### 3.3 `BenchRecord`

```ts
type BenchRecord = {
  schema: "memfit.bench-record/0";
  id: string;                      // sha256 of the canonical JSON without `id` and `hash`
  createdAt: string;               // ISO 8601
  command: string[];               // the exact argv that produced it
  host: HostReport;
  engine: { recipeId: string; version: string; argv: string[] };
  model: { file: string; sha256: string; sizeBytes: number; quant: string; arch: string };
  workload: { name: "decode-8k" | "decode-32k" | "prefill-cold-12k" | "ttft-warm-16k" | "sustained";
              promptSha256: string; maxTokens: number; repetitions: number };
  cache: CacheState;               // cold | warm | uncached | reference
  enforcement: EnforcementReport;  // enforced N GB | unenforced, N GB free
  results: { median: number; min: number; max: number; spreadPct: number; unit: "tok/s" | "ms";
             perRep: number[] };
  memory: MemorySeries;
  parity?: ParityReport;
  validity: ValidityReport;        // valid | INVALID + reasons
  labels: Label[];                 // "enforced" | "unenforced" | "rss-proxy" | "residency-unknown"
                                   // | "simulated-16GB" | "community" | "phase0"
  hash: string;                    // sha256 over the canonical JSON including `id`
};
```

### 3.4 `ValidityReport`, `CacheState`, `ParityReport`

```ts
type ValidityReport = {
  status: "valid" | "INVALID";
  reasons: string[];               // "on battery", "thermal: serious", "swap delta 312 MiB", ...
  preflight: { acPower: boolean; thermal: string; freeBytes: number; swapStartBytes: number;
               loadAvg1: number };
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
  referenceRecordId: string;       // the engine's own fully resident run
  agreementTokens: number;         // length of the identical prefix
  top1AgreementPct: number;
  klMean?: number; pplDeltaPct?: number;   // only where logprobs exist
  aaBoundPct: number;              // A/A distance of the reference against itself
  pass: boolean;
};
```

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
  input: { memBytes: number; macClass: string; modelId?: string; ctx: number; goal: "coding" };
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

- Canonical form: keys sorted, no insignificant whitespace, numbers as JavaScript prints
  them, UTF-8.
- `id` = sha256 of the canonical record without `id` and `hash`. `hash` = sha256 of the
  canonical record without `hash`. The results checker recomputes both.
- The helper lives in `contracts/src/canonical.ts` (owned by P0-01) and is the only
  implementation.
