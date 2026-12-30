# Data contracts

> All contracts live in `packages/contracts/src/<contract>.ts`, one file per contract, as zod
> schemas with inferred types. `packages/contracts/src/index.ts` re-exports every file and is
> created once, in P0-01, with all files listed. JSON Schemas are generated into
> `packages/contracts/schema/` by `pnpm -C packages/contracts build`.

## 1. Versioning

- Every persisted document has a `schema` field such as `"memfit.bench-record/1"`.
- **v0** contracts exist during Phase 0. Phase 0 stories may change the contract file they own
  (see the owner column in §2). Rows written in Phase 0 carry `/0` and are never headlines.
- **v1** is frozen in steps. W0-01a and W0-01c froze the contracts that no measurement can
  change: `gguf.ts`, `net.ts` and `catalogue.ts`, then `gateway.ts`. W0-01b freezes every
  other contract after K1. The
  version column in §2 and the `<NAME>_CONTRACT_VERSION` marker of each file say which
  state a contract is in.
- After a contract is frozen, a breaking change needs a new major version, a migration in
  `contracts/src/migrate/`, and a dedicated serial story. Additive optional fields are a
  minor change and still go through a serial story, because the file is hot.
- `pnpm -C packages/contracts build` exports a JSON Schema for each frozen contract and none
  for a contract still at v0.
- Unknown fields are rejected (`.strict()`) in committed results and recipes, and ignored in
  engine responses.

## 2. Contracts

| Contract | File | Persisted | Version | Owner | Used by |
|---|---|---|---|---|---|
| `MemorySample`, `MemorySeries` | `memory.ts` | inside BenchRecord | v0 | P0-02 | footprint, bench |
| `HostReport` | `host-report.ts` | inside BenchRecord, `doctor --json` | v0 | P0-02 | host-probe, bench, planner |
| `Recipe` | `recipe.ts` | `recipes/*.json` | v0 | P0-03 | recipes, bench |
| `BenchRecord` | `bench-record.ts` | `results/**.json` | v0 | P0-04 | bench, results, planner, site |
| `WorkloadName`, `BenchResults`, `BenchPrompt`, `BenchLatency`, `RequestEvidence` | `workload.ts` | inside BenchRecord | v0 | P0-38 | bench |
| `ValidityReport` | `validity.ts` | inside BenchRecord | v0 | P0-05 | bench |
| `CacheState`, `EnforcementReport` | `cache-state.ts` | inside BenchRecord | v0 | P0-06 | bench |
| `ParityReport` | `parity.ts` | inside BenchRecord | v0 | P0-07 | bench |
| `GgufSummary`, `MemoryBreakdown` | `gguf.ts` | `MemoryBreakdown` inside BudgetPlan | v1 | W0-01a | gguf-meta, planner, models |
| `BudgetPlan`, `PlanOutcome` | `plan.ts` | `plan --json` | v0 | W0-01b | planner, supervisor, cli |
| `CatalogueEntry`, `Catalogue` | `catalogue.ts` | `catalogue/models.json` | v1 | W0-01a | models, planner |
| `LaunchSpec`, `Capabilities`, `EngineEvent`, `ExitClass` | `engine.ts` | no | v0 | W0-01b | engine-llama, engine-fake, supervisor |
| `EngineStats` | `stats.ts` | inside BenchRecord, plan-vs-actual | v0 | W0-01b | bench, supervisor |
| `GatewayConfig` | `gateway.ts` | `~/.memfit/config.json` | v1 | W0-01c | gateway, supervisor, connect |
| `AgentRecipe`, `ConnectRecord` | `connect.ts` | `~/.memfit/connect/*.json` | v0 | W0-01b | connect |
| `NetCall` | `net.ts` | `~/.memfit/logs/net.jsonl` | v1 | W0-01a | net |

A v0 contract belongs to the story in the owner column until W0-01b freezes it. A v1
contract is frozen: it changes only as §1 says.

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
  systemPurgeableBytes?: number;     // purgeable memory of the whole system; absent if not read
};
type MemorySeries = {
  source: "footprint" | "top" | "rss-proxy";
  residency: "vmtouch" | "unknown";
  hz: number;                        // achieved, not requested
  samples: MemorySample[];
  peakCp6Bytes: number;              // max over samples of footprint + modelResident
  sampledPeakBytes?: number;         // max over samples of footprintBytes; absent without a sample
  kernelPeakBytes?: number;          // sum of each process's lifetime peak, from the kernel
  paging?: {                         // whole machine, over the run, in pages
    pageIns: number; pageOuts: number; swapIns: number; swapOuts: number;
  };
  minFreeBytes?: number;             // lowest free memory of the machine seen
  treePurgeablePeakBytes?: number;   // largest purgeable memory of the process tree, from top
  notes?: string[];                  // warnings of the sampler, at most 20; absent without one
  treeChanges?: number;              // changes of the process tree seen while polling
  startupCovered?: boolean;          // a sample before readiness on every launch
  quality?: {
    requestedHz: number;
    maxGapMs: number;                // longest gap between two samples
    missingSamples: number;          // polls that gave no sample
    polls: number;
    residentPolls: number;           // polls that gave a residency reading
    residentHz?: number;             // residency readings per second; absent without a reading
    residentMaxGapMs?: number;       // longest time without one, run start and end included
    ballastVerified: boolean | null; // the wired ballast stayed wired; null without a ballast
  };
};
```

A reading that failed is `null`, never `0`. A sample with a `null` system reading makes the
run INVALID. The K1 report takes its memory verdict only from rows where `hz` is at least
10, `maxGapMs` and `residentMaxGapMs` are at most 200, `missingSamples` is 0,
`startupCovered` is true and every poll gave a residency reading.

`hz` and `maxGapMs` describe the footprint samples. Each of them carries the latest earlier
residency reading, so only `residentHz` and `residentMaxGapMs` show how old that reading can
be.

`kernelPeakBytes` is a cross-check for `sampledPeakBytes`: a spike between two samples raises
only the first. Both leave out the model's resident pages, and neither changes `peakCp6Bytes`.

- It adds the last `phys_footprint_peak` of every process `footprint` measured in the tree,
  also of one that has ended. The processes need not peak at the same time, so with more than
  one process it can be above the true peak of the tree without a missed spike.
- It is absent when a measured process reported no peak, when the source is not `footprint`,
  and in records written before the field existed. A process that ended before `footprint`
  read it is in neither value.
- When a record joins several launches, each peak is the largest of the launches, and absent
  when one launch has none. `notes` keeps the first 20 different texts of all launches.

`systemPurgeableBytes`, `paging`, `minFreeBytes` and `treePurgeablePeakBytes` are evidence of
memory that `peakCp6Bytes` does not show: a purgeable cache is in neither half of the peak, and
the swap in use can stay level while pages go out and come back. They change neither the peak
nor the validity of the run (ADR 0002). None of them is ever `null`.

- `paging` is the difference between the first and the last `vm_stat` reading of a launch.
  Every program on the machine counts, so a number above 0 does not say that the engine
  paged. A reading that failed in between loses nothing. `paging` is absent with fewer than
  two readings, and when a counter went backwards, which `notes` then says.
- `minFreeBytes` is "Pages free" of `vm_stat`. It leaves out speculative, inactive and
  purgeable pages, so it is low on a healthy Mac too.
- `treePurgeablePeakBytes` comes from one `top` that runs next to the sampler and reads at
  most once a second, so a shorter peak can be missed. `top` rounds to its unit. A reading
  that lacks a process of the tree is left out; without any complete one the field is absent
  and `notes` says why.
- When a record joins several launches, `paging` is the sum, `minFreeBytes` the lowest and
  `treePurgeablePeakBytes` the largest value; each is absent when one launch has none.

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
  engine: { recipeId: string; version: string; versionCheck?: VersionCheck; argv: string[];
            servedModel?: string };
  model: { file: string; sha256: string; sizeBytes: number; quant: string; arch: string;
           experts?: { count: number; usedPerToken: number; bytes: number } | null;
           estimate?: {                // MemoryBreakdown, §3.8, for the context of the run
             rule: string; ctx: number; weightsBytes: number; expertBytes: number;
             kvBytes: number; kvElementBytes: number; computeBytes: number;
             totalBytes: number } };
  workload: { name: WorkloadName; promptSha256: string; maxTokens: number; repetitions: number;
              prompt?: BenchPrompt };
  cache: CacheState;               // cold | warm | uncached | reference
  enforcement: EnforcementReport;  // enforced N GB | unenforced, N GB free
  results: BenchResults;
  latency?: BenchLatency;
  requests?: RequestEvidence;      // what the measured requests saw; absent before round 4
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
type Configuration = {
  id: string;                      // sha256 of the canonical configuration without `id`
  method: string;                  // "bench/4": the version of the measurement method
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

- `model` is one file or a directory of files, which some engines load. For a file, `sha256`
  is the digest of its bytes. For a directory, `file` is the directory name, `sizeBytes` the
  sum of its files, and `sha256` the digest of the canonical JSON list of
  `{ path, sizeBytes, sha256 }` of every file, sorted by relative path. Links are followed.
  Names that start with a dot are left out, because Finder and engines keep their own state
  there.
- `model.quant` and `model.arch` come from the header of a GGUF file. They are `unknown` for a
  directory, for a file that is not GGUF or cannot be read as one, and `quant` also when the
  header names no quantisation the GGUF specification lists. Rows before P0-61 took `quant`
  from the file name and had `arch: "unknown"`. Neither is part of `configuration`: the model
  is identified by `modelSha256` alone.
- `model.experts` is `null` for a dense model and absent when the header was not read.
- `model.estimate` is what `@memfit/gguf-meta` computes from the header for the context of the
  run (§3.8): an estimate with KV elements in f16, whatever the launch argv sets, and never a
  measurement. Of a model split over several files it covers the one file `model` names. It is
  absent when there is no header, and on rows before P0-61.
- `engine.servedModel` is the name the engine gave in `<basePath>/models` once it was ready and
  before the first request, home directory shown as "~". It is `unknown` when the engine did not
  answer in time or without a usable name, or listed several models and none is the file that
  was asked for. It is absent when the engine ended before it was asked, and on rows before
  P0-61.
- A served name that is a path to another file than the one asked for makes the record INVALID
  with `engine serves another model: <name>`. A name counts as a path when it is absolute,
  starts with `~/`, `./` or `../`, or ends in `.gguf`; a relative one is compared by its file
  name. Any other name, such as `org/model`, is an alias and gives no reason.
- `engine.version` is `unknown` when the probe found none. An `out-of-range` `versionCheck`
  makes the record INVALID.
- `WorkloadName`, `BenchPrompt`, `BenchResults`, `BenchLatency` and `RequestEvidence` are in §3.12.
- `timing.sizingMs` is the sizing pass of the session: engine start, requests and stop.
  `timing.coldTrials` has one entry per request of a cold workload, each with the cache
  state and enforcement of its own engine start.
- `batch`, `microbatch`, `kvK`, `kvV` and `offload` are read from the launch argv;
  `engine-default` when the argv does not set them.
- Every record written in Phase 0 carries the label `phase0`.

A workload whose engine ends before it has a result gets a failure document instead of a
record (P0-58):

```ts
type BenchFailure = {
  schema: "memfit.bench-failure/0";
  id: string;                      // see §4; computed as for a record
  executionId: string;
  configuration: Configuration;    // the same id as the record this run would have written
  createdAt: string;
  command: string[];
  host: HostReport;
  engine: BenchRecord["engine"];
  model: BenchRecord["model"];
  cache: CacheState;
  enforcement: EnforcementReport;
  phase: "launch" | "sizing" | "warm-up" | "measure" | "parity";
  exit: { class: "exit-code"; code: number } | { class: "signal"; signal: string }
      | { class: "timeout" } | { class: "refused" }
      | { class: "killed-by-jetsam"; reason: string };
  memory: MemorySeries;            // the samples up to the end; may be empty
  stderrTail?: string;             // the engine's last stderr lines, home directory replaced
  reasons: string[];               // at least one; the first names the phase and the exit
  hash: string;                    // see §4
};
```

- It is written to `<out>/failures/<id>.json`. It is not a measurement: it has no results and
  no validity, and nothing that reads records takes it as one.
- `timeout`: the engine was not healthy in time, or a request hit its time limit. `refused`:
  the server stopped answering and no exit status was seen. `killed-by-jetsam`: a jetsam
  report written during the run lists the engine's pid as killed, and `reason` is its reason.
  The reports need an administrator account, not root; without access the class stays `signal`.
- An engine that ends in the sizing pass leaves one document per workload that has no size
  because of it. The cache phase had not run, so `enforcement` is `unenforced` and the reasons
  name a requested cap.
- An engine that answers a request with an error has not ended: that is an execution error and
  leaves no document.
- A matrix cell with such a workload is `INVALID`. A resumed matrix does not run it again while
  the configuration is the same; `--redo-invalid` does.

### 3.4 `ValidityReport`, `CacheState`, `ParityReport`

```ts
type ValidityReport = {
  status: "valid" | "INVALID";
  reasons: string[];               // "on battery", "low power mode", "thermal: serious", ...
  preflight: { acPower: boolean; lowPowerMode?: boolean | null; thermal: string;
               freeBytes: number; availableBytes?: number | null; swapStartBytes: number;
               settleMs: number; loadAvg1: number };
  inRun: { thermalWorst: string; thermalSamples: number };   // thermal state during the run
  aa?: { spreadPct: number; boundPct: number };   // A/A calibration of this session
  canary?: { recipeId: string; deltaPct: number }; // canary engine vs its reference row
};
type CacheState = { state: "cold" | "warm" | "uncached" | "reference";
                    residencyBeforePct: number | null; method: "vmtouch-e" | "purge" | "none" };
type EnforcementReport =
  | { mode: "enforced"; capBytes: number; ballastBytes: number; wiredVerified: boolean;
      baselineBytes?: number;        // memory in use before the ballast, measured
      starter?: "llama-server --mlock" | "vmtouch -l";   // what wired it; absent without ballast
      userWireLimitBytes?: number }  // vm.user_wire_limit; absent when unreadable or not needed
  | { mode: "unenforced"; freeBytes: number;
      requestedBytes?: number; reason?: string };  // only when --enforced was not applied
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
for the host to settle before the workload. Low Power Mode gives the reason `low power mode`,
an unreadable one (`null`) `low power mode unreadable`.

The memory minimum applies to `availableBytes` (`available RAM <n> MiB below <n> MiB`). Where
that is `null` or absent it applies to `freeBytes` (`free RAM ...`), which leaves out the file
cache and reads low. Each entry of `HostReport.otherEngines` gives the reason
`another engine holds memory: <name> <n.n> GiB`, an unreadable list (`null`)
`other engines unreadable`.

`footprint peak missed between samples: kernel <n> MiB, sampled <n> MiB (kernel adds the peak of
each process)` means that `kernelPeakBytes` (§3.1) is above `sampledPeakBytes` by more than the
larger of 1 % of the sampled peak and 64 MiB. Both limits are provisional until X1. A series
without one of the two values gets no such reason. For an engine of one process the kernel value
is exact. For several it is an upper bound: processes that peak at different times give the same
reason without a missed spike, and the series cannot show the difference. `paging`,
`minFreeBytes` and purgeable memory never give a reason.

### 3.5 `HostReport`

```ts
type HostReport = {
  schema: "memfit.host-report/0";
  chip: string; model?: string | null;   // hw.model, e.g. "Mac17,2"
  cores: { perf: number; eff: number; gpu: number | null };
  memBytes: number; wireLimitBytes: number; swapUsedBytes: number;
  gpuWorkingSetBytes?: number | null;   // Metal's recommendedMaxWorkingSetSize
  availableBytes?: number | null;       // vm_stat: free + inactive + speculative + purgeable
  otherEngines?: { name: string; residentBytes: number }[] | null;   // see below
  macos: string; power: "ac" | "battery";
  lowPowerMode?: boolean | null;   // null: unreadable, which pre-flight rejects
  thermal: string;                 // "nominal" | "fair" | "serious" | "critical", see below
  diskFreeBytes: number;           // volume of ~/.memfit/models
  macClass: string;                // e.g. "M5-24GB", the key results are grouped by
  engines: { recipeId: string; version: string | null; path: string | null }[];
  tools: { footprint: boolean; vmtouch: string | null; llamaServer: string | null };
  notes?: string[];                // one line per value that could not be read, with its default
};
```

`thermal` is `NSProcessInfo.thermalState`, read with `osascript`. When that fails it comes from
`pmset -g therm`, which shows recorded warnings only: `nominal`, `warning-<level>` or
`unknown`.

`availableBytes` is what macOS can hand out without swapping; it is an upper estimate.
`otherEngines` lists the running model servers with more than 1 GiB resident, largest first. The
programs come from a fixed list (`OTHER_ENGINE_PROGRAMS` in `@memfit/host-probe`), and only the
listed name and the size are written: no path, argument, pid or user. A program outside the list
is never written.

`probeHost` always writes the six optional fields; they are absent in records
written before them. None of them enters `configuration.machineSha256` (§3.3), so records from
before and after stay comparable.

### 3.6 `BudgetPlan` / `PlanOutcome` (v0, frozen in W0-01b)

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

### 3.8 `GgufSummary` / `MemoryBreakdown` (v1)

```ts
type GgufSummary = {
  formatVersion: number;           // GGUF container version from the header
  fileBytes: number;
  architecture: string;            // general.architecture
  name: string | null;             // general.name
  quantisation: string | null;     // from general.file_type, e.g. "Q4_K_M"
  tensorCount: number;
  parameterCount: number;          // sum of the element counts of all tensors
  tensorBytes: number;             // all tensor data
  trainedContext: number;          // <architecture>.context_length
  layers: number;                  // <architecture>.block_count
  embeddingLength: number;         // <architecture>.embedding_length
  attention: { headCount: number; headCountKv: number; keyLength: number; valueLength: number };
  experts: { count: number; usedPerToken: number; bytes: number } | null;   // null: dense model
};
type MemoryBreakdown = {
  rule: string;                    // version of the estimate formulas, "gguf-estimate/1"
  ctx: number;                     // context length the estimate is for
  weightsBytes: number;            // all tensor data
  expertBytes: number;             // of weightsBytes, the expert tensors; 0 for a dense model
  kvBytes: number;                 // KV cache of one sequence of ctx tokens
  kvElementBytes: number;          // bytes per KV element the estimate assumes; 2 for f16
  computeBytes: number;            // compute buffers of the engine
  totalBytes: number;              // weightsBytes + kvBytes + computeBytes
};
```

- A `GgufSummary` is what `gguf-meta` reads from the header, the metadata and the tensor
  index, without loading weights. `headCountKv`, `keyLength` and `valueLength` take their
  usual defaults (`headCount`, `embeddingLength / headCount`) when the file names none.
- The schema rejects sizes that contradict each other: tensor data larger than the file,
  expert tensors larger than all tensor data, more experts used per token than the model
  has, more KV heads than attention heads.
- A `MemoryBreakdown` is an estimate and never a measurement. `rule` names the formulas, so
  a corrected formula changes the rule version and not the shape. `totalBytes` must equal
  the sum of its three parts.

### 3.9 `NetCall` (v1)

```ts
type NetCall = {
  schema: "memfit.net-call/1";
  at: string;                      // ISO 8601, when the call started
  purpose: string;                 // why, e.g. "model-download"; docs/privacy.md lists them
  method: string;                  // upper-case HTTP method
  scheme: "https" | "http";
  host: string;                    // lower case, with the port when the URL names one
  path: string;                    // URL path without query string and fragment
  outcome: "response" | "error" | "refused-offline" | "refused-host";
  status: number | null;           // HTTP status of a response; null for every other outcome
  bytesSent: number;               // body bytes
  bytesReceived: number;           // body bytes
  durationMs: number;
};
```

- One line of `~/.memfit/logs/net.jsonl` per outbound call that `net` made or refused. A
  redirect that `net` follows is a call of its own.
- `refused-offline` and `refused-host` mean no connection was opened, because of `--offline`
  or the host allow-list. `error` means the call was sent and no response arrived.
- The record has no query string, no headers and no bodies, so it cannot carry a
  credential, a prompt or a completion.

### 3.10 `CatalogueEntry` / `Catalogue` (v1)

```ts
type CatalogueEntry = {
  id: string;                      // the id `--model <id>` takes
  name: string;                    // shown to the user
  source: { kind: "huggingface"; repo: string;   // "<owner>/<name>"
            revision: string;      // commit, 40 hex digits; never a branch or a tag
            file: string };        // path of the .gguf file inside the repository
  sha256: string;                  // of the file
  sizeBytes: number;
  quantisation: string;            // e.g. "Q4_K_M"
  licence: "Apache-2.0" | "MIT";   // base-model licence, ADR 0007 §5
  licenceUrl: string;              // https, where the publisher states the licence
};
type Catalogue = {
  schema: "memfit.catalogue/1";
  models: CatalogueEntry[];        // each id once
};
```

- `catalogue/models.json` is one `Catalogue`. One entry is one file: the `sha256` is the one
  a bench record carries in `model.sha256`.
- `source.file` has no `.` or `..` segment and no leading slash.
- A model with another licence is not in the catalogue; it needs `--allow-unverified`.

### 3.11 `GatewayConfig` (v1)

```ts
type GatewayConfig = {
  schema: "memfit.gateway-config/1";
  port: number | null;             // on 127.0.0.1; null: a random free port at every start
  allowedOrigins: string[];        // exact Origin values; empty: no browser page may call
  limits: {
    requestBytes: number;          // largest request body
    headerBytes: number;           // largest request line and header block together
    concurrentStreams: number;     // requests proxied at the same time
  };
};
```

- `~/.memfit/config.json` holds what the user may set on the gateway
  ([ADR 0004](adr/0004-local-listener-security.md)). The gateway supplies the defaults when
  the file does not exist.
- There is no bind address: the gateway listens on `127.0.0.1` only. There is no token: it
  lives in the Keychain or in a `0600` file. A file that names either is rejected.
- An origin is written as a browser sends it: lower case, no path, no default port. `*` and
  `null` are rejected.
- The upstream engine address is not here. It changes with every run and is passed to the
  gateway by the process that starts it.

### 3.12 Workload parts of `BenchRecord`

`workload.ts` holds what a workload contributes to a record, apart from the record itself, so
that a workload can change without touching `bench-record.ts`.

```ts
type WorkloadName =
  | "decode-8k" | "decode-32k" | "prefill-cold-12k" | "ttft-warm-16k" | "sustained"
  // run only when named:
  | "prefill-cold-4k" | "prefill-cold-16k" | "ttft-warm-8k" | "ttft-warm-32k";
type BenchPrompt = {               // BenchRecord.workload.prompt
  nominalCtx: number | null; target: number | null;
  tokensMin: number | null; tokensMax: number | null;
};
type BenchResults = {              // BenchRecord.results
  median: number; min: number; max: number; spreadPct: number; unit: "tok/s" | "ms";
  perRep: number[];
};
type BenchLatency = {              // BenchRecord.latency
  ttftMs: { p50: number | null; p90: number | null; p95: number | null };
  interTokenMedianMs: number | null; sustainedDropPct: number | null;
  usableAnswerMedianMs: number;
};
type RequestEvidence = {           // BenchRecord.requests: over all measured requests
  reasoningEvents?: { min: number; max: number };
  firstAnswerMedianMs?: number | null;
  cachedTokensMax?: number | null;
  engineDecode?: EngineRate | null;
  enginePrefill?: EngineRate | null;
  corpusSha256?: string;
  tokensPerWord?: number | null; templateTokens?: number | null;
};
type EngineRate = { medianTps: number; maxDiffPct: number | null };
```

- A run that names no workload measures the first five. The other four run only when a command
  or a matrix cell names them: `prefill-cold-4k` (context 4096) and `prefill-cold-16k` (16384)
  give the prefill rate in tok/s, `ttft-warm-8k` (8192) and `ttft-warm-32k` (32768) the time to
  first token in ms. Each asks for one output token.
- `warm` in a name means that a short request loaded the weights before the measured ones. It
  does not mean a warm prompt cache: the limit on cached prompt tokens below holds for every
  workload.
- `BenchPrompt`: a sized workload names a nominal context; its `target` is that context minus
  `maxTokens` minus the template reserve. `tokensMin` and `tokensMax` are the smallest and
  largest prompt count the measured requests reported. `sustained` has no target.
- A generated token is a streamed event with content (`delta.content`) or reasoning
  (`delta.reasoning_content` or `delta.reasoning`). `ttftMs`, `interTokenMedianMs` and the
  decode rate use both kinds, as `completion_tokens` counts both.
- `RequestEvidence`: every field is optional; a record written before a field existed lacks it.
  - `reasoningEvents`: the fewest and the most reasoning events in one measured request; both
    are 0 for an engine that streams none.
  - `firstAnswerMedianMs`: the median time from sending the request to its first content
    event, over the requests that have one; null when the token budget of every request ended
    during the reasoning. Without reasoning it is the median time to first token.
  - `cachedTokensMax`: the most prompt tokens the engine took from its prompt cache for one
    measured request (`usage.prompt_tokens_details.cached_tokens` or `timings.cache_n`, the
    larger one); null when it reported no count, so reuse was not checked.
  - `engineDecode`, `enginePrefill`: the engine's own rates (`timings.predicted_per_second`,
    `timings.prompt_per_second`) as evidence next to `results`, never in place of it; null when
    it reported none. A decode rate for a single token is not kept.
  - `medianTps` is the median over the requests. `maxDiffPct` is the difference of largest size
    between the engine's rate and memfit's for the same request, in percent of memfit's;
    positive when the engine claims to be faster, null when memfit has no rate to compare.
    memfit's prefill rate here is the prompt tokens that were not cached over the time to the
    first token, so it includes the request overhead, which weighs most on short prompts.
    There is no limit yet.
  - `corpusSha256`: sha256 of the canonical JSON of the passages the prompts are cut from:
    original English prose and TypeScript source written for memfit. A prompt is a line that
    names the workload and the request, then passages in an order seeded by that name. The
    word count alone decides which passages are used, so prompts of one size have the same
    token count up to their name. Records without this field used random common words, and
    their numbers are not comparable with records that have it.
  - `tokensPerWord`, `templateTokens`: from the sizing pass. `templateTokens` is what the chat
    template adds, extrapolated from a request of one word, so it is off by the few tokens the
    request's name takes beyond an average word. `tokensPerWord` is the rest of the confirmed
    prompt's count over its whitespace-separated words. Both are null without a confirmed
    size, as for `sustained`.
- A measured request ends the workload with an error, and no record, when the engine reports
  the prompt as cut (`truncated: true`), when it reports more cached prompt tokens than the
  template reserve (64), or when the answer has no generated token.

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
   of the memory series, with `residentHz` and `residentMaxGapMs` in it, and
   `configuration.promptTarget`. v1 decides which of them become required.
4. `configuration.method` is a free string and `tokenizerSha256` equals `modelSha256`,
   because the GGUF embeds the tokenizer.
5. The thresholds that decide validity live in the bench code, not in a contract.
6. A recipe's `versions` may be a description that no code checks.
7. The results checker is a skeleton until W1-10 and recomputes nothing yet.
8. Round 4 (P0-38 to P0-70) added the fields below. All are optional, so rows of `bench/3` and
   before still parse. v1 decides for each whether it stays and whether it becomes required.
   - `MemorySample`: `systemPurgeableBytes`.
   - `MemorySeries`: `sampledPeakBytes`, `kernelPeakBytes`, `paging` (`pageIns`, `pageOuts`,
     `swapIns`, `swapOuts`), `minFreeBytes`, `treePurgeablePeakBytes`, `notes`. The series does
     not say how many processes it measured, so the footprint peak check cannot tell a missed
     spike from processes that peaked at different times.
   - `HostReport`: `model`, `gpuWorkingSetBytes`, `availableBytes`, `otherEngines` (`name`,
     `residentBytes`), `lowPowerMode`, `notes`.
   - `ValidityReport.preflight`: `lowPowerMode`, `availableBytes`.
   - `EnforcementReport`, enforced: `baselineBytes`, `starter`, `userWireLimitBytes`;
     unenforced: `requestedBytes`, `reason`.
   - `BenchRecord.engine`: `servedModel`.
   - `BenchRecord.model`: `experts` (`count`, `usedPerToken`, `bytes`) and `estimate` (`rule`,
     `ctx`, `weightsBytes`, `expertBytes`, `kvBytes`, `kvElementBytes`, `computeBytes`,
     `totalBytes`).
   - `BenchRecord.requests`: `reasoningEvents` (`min`, `max`), `firstAnswerMedianMs`,
     `cachedTokensMax`, `engineDecode` and `enginePrefill` (`medianTps`, `maxDiffPct`),
     `corpusSha256`, `tokensPerWord`, `templateTokens`.
9. Round 4 also added four values of `WorkloadName` (`prefill-cold-4k`, `prefill-cold-16k`,
   `ttft-warm-8k`, `ttft-warm-32k`) and the document `BenchFailure`
   (`memfit.bench-failure/0`, §3.3) with its own fields `phase`, `exit` (`class`, `code`,
   `signal`, `reason`), `stderrTail` and `reasons`. v1 decides whether a failure document is
   frozen with the record.
10. The label `simulated-16GB` was reserved from the start and is set since `bench/4`: a wired
    cap of exactly 16 GB on a Mac with more memory.
