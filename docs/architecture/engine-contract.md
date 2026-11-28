# Engine contract

> Applies to `packages/engine-llama` (the only code adapter) and `packages/engine-fake`.
> Types live in `packages/contracts/src/engine.ts` and `stats.ts`, frozen in W0-01.
> `bench` uses recipes instead ([ADR 0008](adr/0008-recipes-as-data.md)); it consumes the
> same `EngineStats` shape.

## 1. Scope

The supervisor starts exactly one engine: stock `llama-server` from Homebrew, inside a probed
version range. It talks to it over HTTP only. It never links `libllama`
([ADR 0006](adr/0006-subprocess-not-libllama.md)) and never passes a flag it did not probe.

## 2. Probe and capabilities

```ts
type Capabilities = {
  binary: string;                  // absolute path
  version: string;                 // as printed by `llama-server --version`
  build: number | null;            // upstream build number, used for the range check
  inRange: boolean;                // against ENGINE_RANGE in engine-llama
  flags: Set<string>;              // parsed from `--help`
  features: {
    unixSocket: boolean;           // to verify in W1-02; fallback below
    apiKey: boolean;
    moeCacheMib: boolean;          // --moe-cache-mib (merged #29887)
    moeCacheHostMib: boolean;      // --moe-cache-host-mib (#33248, once merged)
    slotSave: boolean;             // --slot-save-path + /slots save/restore
    metrics: boolean;              // --metrics
    mlock: boolean;
  };
};
```

- `probe(binary)` runs `--version` and `--help` with a 5 s timeout and a scrubbed env.
- Outside the range, `run` refuses with exit 2 and names the tested range. `--engine-unsupported`
  overrides it with a warning. The nightly compat job (W1-13) updates the range.
- A flag that the plan needs and the probe did not find is a refusal, not a silent drop.

## 3. Launch

```ts
type LaunchSpec = {
  engine: "llama-server";
  binary: string;
  model: { path: string; sha256: string };
  ctx: number;
  listen: { kind: "unix"; path: string } | { kind: "tcp"; host: "127.0.0.1"; port: number; apiKey: string };
  moeCacheMib?: number; moeCacheHostMib?: number;
  slotSavePath?: string;
  extraArgs: string[];             // only from an allow-list in engine-llama
  env: Record<string, string>;     // built from scratch: PATH, HOME, TMPDIR, LANG only
  readyTimeoutMs: number;
};
```

- `toArgv(spec, caps)` is a pure function with snapshot tests for every supported version.
- Listen: a UNIX socket in `~/.memfit/run/<id>/` (mode 0700) if `caps.features.unixSocket`.
  Otherwise loopback on a random free port with a random per-run `--api-key` that only the
  gateway knows. Either way the gateway is the only listener other processes can reach
  ([ADR 0004](adr/0004-local-listener-security.md)).
- stdout / stderr go to `~/.memfit/logs/engine-<id>.log`, capped, with prompts never written
  (`--log-disable` of prompt content where available; otherwise the log is truncated to
  lifecycle lines by a filter).

## 4. Lifecycle events

```ts
type EngineEvent =
  | { type: "starting"; pid: number; at: string }
  | { type: "loading"; at: string; progress?: number }
  | { type: "ready"; at: string; loadMs: number }
  | { type: "degraded"; at: string; reason: "pressure-warn" | "pressure-critical" | "swap-growth" | "slow-decode" }
  | { type: "exited"; at: string; code: number | null; signal: string | null; class: ExitClass };

type ExitClass = "clean" | "upstream-error" | "jetsam" | "crash" | "timeout";
```

Ready means `GET /health` returned 200. 503 means loading. Any other status, or no answer
within `readyTimeoutMs`, ends in `timeout` (the supervisor sends SIGTERM, then SIGKILL after
5 s).

Exit classification, first match wins:

| Class | Rule |
|---|---|
| `clean` | We asked it to stop and it exited 0 or by our SIGTERM |
| `timeout` | We killed it because ready or a request deadline passed |
| `jetsam` | SIGKILL we did not send, with pressure `critical` or a jetsam log entry within ±5 s |
| `crash` | SIGSEGV, SIGBUS, SIGABRT, SIGILL, or SIGKILL with no pressure evidence |
| `upstream-error` | Non-zero exit code; the last stderr lines are kept (prompt-free) |

## 5. Stats

```ts
type EngineStats = {
  promptTokens: number; completionTokens: number;
  prefillTps: number | null; decodeTps: number | null;   // from response `timings` if present
  ttftMs: number; totalMs: number;                        // measured by us, always
  source: "timings" | "client-clock";
};
```

Our own clock is authoritative for `bench` headline numbers. Engine-reported timings are
recorded next to them for cross-checking.

## 6. Supervisor policy (L2, W2-03)

- Restart on `crash` or `upstream-error` at most 3 times in 10 minutes, with backoff 1 s,
  5 s, 30 s. Never restart after `jetsam`: re-plan with a smaller budget instead
  (pressure shrink) and tell the user.
- On `degraded: pressure-critical`, save slots if supported, stop, re-plan with the budget
  reduced by the observed overshoot, restart, restore slots.
- Plan-vs-actual: after each session, compare the plan's expected decode and CP6 with the
  measured ones and print the delta. Never upload it.

## 7. FakeEngine

`packages/engine-fake` implements the same HTTP surface and lifecycle so that everything
above runs in the gate without Metal:

- `/health` (503 → 200 after a scripted load time), `/v1/chat/completions` with SSE streaming,
  `/v1/models`, `/metrics`, `/slots` save / restore.
- Deterministic tokens from a seed; configurable prefill and decode rates; optional logprobs
  with a scripted divergence point (for parity tests).
- Fault scripts: crash after N tokens, hang, slow load, exit with code, self-SIGKILL (jetsam
  simulation with a fake pressure source), memory growth reported to a fake sampler.
- Runs as a real child process (`node engine-fake/bin.mjs --script <file>`) so spawn, signals
  and exit classes are exercised for real.
