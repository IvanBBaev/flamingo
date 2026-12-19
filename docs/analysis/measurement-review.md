# memfit measurement review and feature backlog

Reviewed 2026-12-19 against `d210918`. The [roadmap](ROADMAP.md) owns delivery status.
This is a baseline review and a set of proposals, with P0-22 selected for implementation.
No real model, performance forecast, market research or hardware calibration underlies these findings.

## Where the product stands

At the baseline, 72 of 215 estimated release hours were credited (33.5%). This measures
planned effort. Only bench of nine CLI entries has an implementation. Five recipes, a fake
engine, a sampler, cache preparation, enforcement, validity, parity and K2 tasks and harness
exist. X1 calibration, X2/X3 engine and parity runs, and X4 quality evaluation remain open.
The GGUF reader, planner, model store, results, distribution and runtime integrations are
unfinished. Keep the existing package boundaries and the no-engine-code decision.

The product should help a developer decide what fits, what will run well with other apps
open, how much context is safe, which settings improve performance, and whether an update
made it worse. Every recommendation needs an evidence trail and a way to reproduce it.

## Measurement risks and acceptance criteria

Prefer resolving G01–G10 before collecting K1 evidence. Use X1 to test the measurement
method itself. Keep diagnostic records separate from rows eligible for ranking.

### P0-22 — Streaming integrity and token accounting (G01–G03)

Owns `packages/bench/src/client/**` and `packages/bench/src/workloads/**`.
In the baseline, readStream accepted EOF and counted nonempty content events as tokens.
With fetch replaced by two SSE content deltas, no terminal marker, no finish reason or usage,
a clock advancing 100 ms per call and one repetition, runWorkload returned 10 tok/s for
decode-8k and 120,000 tok/s for prefill-cold-12k. These are synthetic artifacts.
The latter used 12,000 prompt words as tokens. Context fit also uses words plus a template
allowance. The decode-8k workload requests 8,000 words and 256 output tokens plus 64
reserved tokens, so a context of 8,192 is skipped. Follow up with tokenizer-based sizing.

1. Reject missing terminal markers, missing or unsupported finish reasons, stream errors
   and empty content. Accept valid split CRLF frames and usage trailers.
2. Require reported positive integer prompt usage for prefill. Require full output usage
   for fixed-budget timed requests and matching event counts for decode timing.
   Reject short output and ambiguous chunking before aggregation. Keep parity independent
   of fixed-length workload requirements.
3. Exercise the failure modes with synthetic streams and keep valid FakeEngine timings.
   No persisted schema changes. Future per-repetition evidence should retain requested,
   prompt and generated counts, count source, content events, completion and rejection reasons.

### P0-23 — Cold repetitions (G04)

Runner prepares cache and launches once before the repetitions loop. Two of three requests
can reuse pages, dominating the median. Require a fresh engine, eviction and verified
residency per cold repetition. Test three independent cycles and teardown on failure.
Keep warm reuse intentional. Separate startup, load, prefill and time to first token (TTFT).

### P0-24 and P0-25 — Coverage (G05–G07)

Runner starts sampling after launch. Footprint reads the process tree once and only
downgrades failed residency parsing on the first tick. Capture startup and late children.
Inject a transient child, a startup spike and a failed middle residency poll. Missing
observations must remain unknown. Report requested and achieved Hz, maximum gap, missing
samples, residency coverage, tree changes and startup coverage. Reject inadequate coverage
for official CP6 comparisons. ADR 0002 targets at least 10 Hz. During X1 check whether
footprint plus resident model pages double counts mapped pages for any engine. This is
an open calibration question. Verify ballast stays wired and recovers from interrupted runs.

### P0-26 — Identity (G08, G11)

Runner omits structured context. Separate configuration identity, individual execution ID
and content hash. Include model and executable digests, recipe hash, engine version, context,
batch and microbatch, KV format, offload, prompt and tokenizer identity, cache policy, cap,
method version and machine fingerprint. Specify timestamp exclusions consistently.
Test one-field changes, stable port normalization, interrupted writes, resume and reproduction.

### P0-27 — References (G10, G13)

Runner calls parity onSealed after writing even for invalid runs. Require valid, fully
resident, uncapped, complete reference runs with known build and compatible settings.
Preserve prior references. Test that rejected runs leave the active reference unchanged.

### P0-28 — Automation (G09)

The CLI prints INVALID and returns success. Specify exit codes for all-valid, mixed,
invalid, execution failure and usage errors. Preserve diagnostic rows and test shell status.

### P0-29 — Calibration and statistics (G12)

assertComparable checks recipe, model, workload and unit. Define allowed differences
for A/A, cross-build, cross-machine and cross-budget comparisons. Reject accidental context,
cache, budget or build drift. Add paired comparisons, confidence intervals, median absolute
deviation, run variance, failure rate, inter-token latency, sustained degradation and time to
usable answer. Report TTFT P50/P90/P95 only with adequate samples. Proposed profiles are
quick (3), standard (7–10), scientific (predefined precision, stopping rule and maximum).
Validate coverage of intervals under the stopping rule before publishing.

## Release checks

Development gate covers compilation, lint, tests and packaging. At baseline results.checkAll
returns success for zero rows and scripts/nightly-compat.mjs only logs a placeholder.
Add negative fixtures for malformed rows, invalid labels and unexpected engine flags.
Measurement gate should require calibration and clean samples. Publication gate should
require reproducible eligible rows, schema checks and version pins. Release gate should
exercise installation, a compatibility probe and a minimum verified dataset.

## Existing features to extend

These labels refer to this review. The roadmap retains its original feature numbering.

| Area | Related work | User outcome and acceptance example |
|---|---|---|
| Explainable planning | W0-03, W1-05 | Show weights, KV, compute, runtime, reserve, headroom and alternatives. Explain exclusions and cite rows. Keep plan/1 within one file digest. Expose JSON, minimum speed and maximum TTFT filters. |
| Doctor | W1-03, P0-19 | Diagnose hardware, power, pressure, engines, Metal, disk, wire limit and missing tools. Explain readiness per workload, with fixes and JSON. |
| GGUF inspector | W1-04 | Offer offline inspect with dense/MoE metadata, active experts, tensors by quant, layers, tokenizer, context limit and memory curves at 4K–64K. Mark unknown overhead. |
| Regression tracking | P0-21 | Save named baselines, show absolute and relative deltas for speed, TTFT, peak and parity. Fail CI on a configured, statistically meaningful regression. |
| Interactive explorer | W1-11, W1-16 | Filter by Mac, reserve, model, context and workload. Show speed vs memory, context curves, timelines, version trends, raw records and launch commands. Add quality and Pareto views after K2. |

## Additional feature backlog

Value and effort are judgement calls on a 1–5 scale. Examples describe proposed behavior.

| ID | Priority | Value / effort | Deliverable and success condition |
|---|---|---|---|
| N01 | P1 | 5 / 4 | Auto-tune within time and memory limits. Discover supported settings, filter statically, run short trials, eliminate weak candidates, verify finalists with full runs and parity. Compare against defaults. Search context, batches, GPU layers, KV, flash attention, threads, mapping and expert offload. |
| N02 | P1 | 5 / 3 | Find maximum context using static bounds, bounded search and boundary verification. Separate estimated, verified and recommended sizes. Honor speed, TTFT, pressure and swap constraints. |
| N03 | P1 | 5 / 3 | Watch a PID live. Chart footprint, residency, pressure, thermal changes and available speed. Export a timeline and show unknown metrics explicitly. |
| N04 | P2 | 4 / 3 | Simulate RAM and context combinations for purchase decisions. Separate theoretical fit, measurement, interpolation and missing data. Never infer speed on an unseen chip from RAM alone. |
| N05 | P2 | 5 / 4 | Version scenarios for chat, coding, RAG, tools, summarization, autocomplete, batch and reasoning. Measure responsiveness, correctness, retrieval, tool validity, tail latency or throughput as appropriate. |
| N06 | P2 | 5 / 4 | After K2, show pass rate, correct tasks per minute and per GiB, time to correct solution and tool success separately. Keep trade-offs visible. |
| N07 | P2 | 4 / 4 | Replay local JSONL with agent turns, tools, large system prompts and shared prefixes. Require opt-in for content retention and provide redaction. |
| N08 | P2 | 4 / 3 | Compare cold, repeated, shared-prefix, changed suffix and growing contexts. Report reuse, eviction, compression, KV size and TTFT. |
| N09 | P3 | 3 / 4 | Optional power and thermal measurements. Report availability, tokens per joule, peak and mean power, throttling time, battery impact and 5/15/30 minute degradation. |
| N10 | P1 | 4 / 2 | Local history by date, model, OS, engine and configuration. Recover baselines, tuning results and version regressions. |
| N11 | P1 | 5 / 3 | Derive a budget from current usage and explicit reserve. Save development, dedicated and mobile profiles. Explain how the budget was calculated. |
| N12 | P1 | 4 / 2 | Export shell, JSON and reusable profiles first. Add environment and runtime adapters only when settings translate faithfully. Flag omissions. |

## Suggested sequence and success measures

- v0.1 candidate additions are inspector, explanations and regression reporting alongside
  bench, doctor, plan, installation and reproduction. Keep offline no-data guidance.
- v0.2 optimization can progress independently of the K2 gate for run, serve and connect.
  Start with context search, history, export and monitoring, then tuning.
- v0.3 could add workloads, cache experiments, replay and quality-aware recommendations.
- v0.4 could expand the explorer, simulators, community coverage and energy reporting.
- Extract statistics, configuration, tuner, history, monitor, scenarios and exporters
  packages only when consumers justify separate boundaries.
- Defer a custom engine or model format, hosted inference, chat and desktop UI,
  additional operating systems, universal scores and fitted predictions on sparse data.
  Never publish private runs automatically.

Proposed targets are zero incomplete official generations, zero invalid planner inputs,
zero silent budget violations, verified cold starts for all cold trials and reproducible
configuration for every published row. Track cross-day drift (target at most 10% under
controlled conditions), first diagnosis under 30 seconds, offline planning under one second,
tuning improvement by model and independent reproductions per Mac class. Calibrate these
targets with real runs before adopting them as release requirements.
