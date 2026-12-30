# How memfit measures

This document defines every term a memfit result uses, states how each number is produced
and describes how to correct a result you think is wrong. It is written for people who read
the results, for people who reproduce them and for authors of the engines that are measured.

**Status: developer preview.** No row measured on a real engine has been published yet. A
value marked **provisional** is a default that a named roadmap story still has to confirm
on real hardware; the story is named next to the value and the full list is in
[§12](#12-provisional-values). The architecture decisions behind this document are
[ADR 0002](architecture/adr/0002-memory-metric.md) (memory),
[ADR 0003](architecture/adr/0003-neutral-ranking-rule.md) (ranking) and
[ADR 0008](architecture/adr/0008-recipes-as-data.md) (recipes).

## 1. What a row is

A **row** is one workload, run on one engine build with one model file on one Mac under one
memory budget. `memfit bench` writes it as a JSON **record**.

- **Engine:** a program that serves a model over an OpenAI-compatible HTTP API, for example
  `llama-server`. memfit contains no engine code; it starts the engine as a subprocess.
- **Recipe:** the JSON file in `recipes/` that says how one engine build is started and
  checked ([§9](#9-how-an-engine-is-run)).
- **Model file:** one GGUF file, identified by its SHA-256. Two quantisations of one model
  are two model files. Some engines load a directory instead of one file. Its size is then
  the sum of its files, and its SHA-256 covers the relative path, size and SHA-256 of every
  file in it; names that start with a dot are left out. Where this page says model file, it
  means that directory too.
- **Mac class:** chip and memory size, for example `M5-24GB`. Results are grouped by it.
- **Context length:** the context window, in tokens, the engine was started with (`--ctx`).
- **Budget** (also **cap**): the amount of memory the run was allowed, in GB
  ([§3](#3-the-memory-budget)).
- **Command:** the exact argument list that produced the record, with the home directory
  shown as `~`. Running it again reproduces the row.

A record is **sealed**. Its `id` is the SHA-256 of its canonical JSON without `id`, `hash`
and the timestamp, and its `hash` covers everything but itself. A record whose `id` or
`hash` does not match its content is rejected when it is read. The exact shape is in
[data-contracts.md](architecture/data-contracts.md).

Every record names the **method version** it was measured with, now `bench/4`. The versions
and what each one changed are in [§13](#13-method-versions).

A run whose engine ended before it had a result has no numbers, so it is not a row. It leaves
a **failure document** in the `failures/` directory next to the records: the phase in which
the engine ended, its exit, the memory samples up to then and the last lines it printed. The
exit is an exit code, a signal, a time limit, a server that stopped answering, or
`killed-by-jetsam` when a macOS memory report from the time of the run lists the engine as
killed. Those reports can need an administrator account; without access the exit stays the
signal. The report shows such runs as "did not fit" next to the rows, never as a result.

## 2. Memory: the CP6 peak

"Tokens per second at N GB" means nothing unless the memory figure is defined. memfit uses
one definition, called **CP6**:

> The peak, over the run, of the summed `phys_footprint` of the engine's process tree plus
> the resident pages of the model file, at a stated context length that includes the KV
> cache, sampled at 10 Hz or faster.

- **`phys_footprint`** is the kernel's figure for the memory a process is charged with,
  the one behind the "Memory" column of Activity Monitor. memfit reads it with
  `/usr/bin/footprint` and sums it over the engine process and its children.
- **Resident pages of the model file** are the parts of the GGUF file that are in RAM
  through the page cache. An engine that maps the file does not own those pages, so
  `phys_footprint` alone would not count them. memfit reads them with `vmtouch -f`, which
  follows links, so a model linked by `memfit import` is measured like the file itself.
- **Peak memory** on the results page is the CP6 peak.

Each record keeps every sample and says how good the sampling was: the achieved rate, the
longest gap between two samples, the number of missing samples, and whether there was a
sample before the engine reported ready.

`vmtouch` reads the whole page map of the model file, so it gets slower as the file grows and
can fall behind the footprint samples. The record therefore gives its own rate and longest gap
for the residency readings. Between two of them a short peak of the model's pages can be
missed. `memfit bench --report --k1` accepts a peak only when neither gap is above 200 ms.

**Kernel peak.** macOS keeps the highest `phys_footprint` each process ever had. memfit adds
these values over the process tree and stores the sum next to the **sampled peak**, the
largest footprint sum of any sample. Both leave out the model file's resident pages. If the
kernel peak is clearly higher, the sampler missed a spike and the run is INVALID
([§6](#6-validity)). For an engine of one process the kernel peak is exact. For several it is an
upper bound, because they need not peak at the same moment. It is absent when the footprint
came from `top` or from the resident set size. It never replaces the CP6 peak.

**Evidence the peak does not show.** These values are stored and shown in the report. They
change neither the CP6 peak nor the validity of a run:

- **Paging:** pages read in, paged out, swapped in and swapped out during the run, from
  `vm_stat`. They count every program on the Mac, so a number above 0 does not prove that the
  engine paged.
- **Least free memory** of the whole Mac during the run.
- **Purgeable memory** of the engine, from one `top` that runs next to the sampler, and of the
  whole Mac. macOS can take purgeable memory back at any time, and `phys_footprint` does not
  count it. `top` costs CPU time of its own, and a short launch often ends before it gives a
  complete reading; the value is then absent.

**An estimate is not a measurement.** For a GGUF file the record also holds the memory
estimate computed from the file's header (rule `gguf-estimate/1`), with the KV cache in f16
whatever the engine was told to use. The report shows it next to the measured peak.
`memfit inspect` prints the same estimate without starting an engine.

When a tool is missing, memfit falls back and labels the row, so that rows from different
tools are never mixed up:

| Need | Primary tool | Fallback | Label |
|---|---|---|---|
| Footprint | `footprint` | `top`, then resident set size | `rss-proxy` when resident set size is used |
| File residency | `vmtouch` | none | `residency-unknown`; the row cannot be `cold` |

**Provisional (P0-08):** that `footprint` agrees with Activity Monitor within 2 %, and that
10 Hz is reached on the reference Mac.

## 3. The memory budget

macOS has no switch that limits a process to N GB. memfit states which of two things
happened:

- **`enforced`:** `bench --enforced N` first fills memory with a **ballast**, a wired
  allocation that cannot be paged out, sized so that only N GB stay free for the engine and
  the model file. The record carries the cap, the ballast size and whether the ballast was
  seen as wired. For a program memfit does not start, `memfit hold --enforced N` places the
  same ballast and keeps it until Ctrl-C. Start the program only after `hold` says the cap
  is held: memory in use before that counts as already taken, not as part of the N GB. `hold`
  refuses when it cannot enforce the cap, and exits 1 if the ballast is lost on the way.
  `hold --enforced N -- <command>` starts the program itself once the cap is held.
- **`unenforced`:** no ballast. The record says how much memory was free when the run
  started. The engine could have used more than any figure quoted next to it.
- **`simulated-16GB`:** an enforced run on a Mac with more memory that stands in for a
  16 GB Mac. It is not a measurement on a 16 GB Mac. A record gets this label when the cap is
  exactly 16 GB, the ballast was seen as wired and the Mac has more than 16 GB.

A cap that was asked for but is not in force never passes as enforced. The row is INVALID with
the reason "enforcement: N GB requested, not applied" and says why, and the record is
`unenforced`. With `--require-enforced` the bench stops before it starts an engine instead.

An enforced record also says how much memory was in use before the ballast, which program held
the ballast, and the macOS limit on wired memory where it matters.

**Provisional (P0-08):** that the ballast is visible as wired and is not swapped out.

## 4. Cache states

How much of the model file is already in RAM when the engine starts changes every number.
Each record states the **cache state** and the measured **residency** (the share of the
file that was resident) right before launch.

| State | Meaning |
|---|---|
| `cold` | The file was evicted from the page cache and at most 1 % of it was resident. |
| `warm` | Whatever the page cache held. Also recorded when a requested state could not be reached. |
| `uncached` | No cache preparation was done. |
| `reference` | At least 99 % of the file was resident. Used as the reference for parity ([§7](#7-parity)). |

Eviction uses `vmtouch -e`, and it follows links too. memfit never runs `purge` itself.

**Provisional (P0-08):** that eviction reaches about 0 % on the reference Mac, which is
what the 1 % threshold assumes.

## 5. Workloads and speed

A **workload** is a prompt size and an output length, repeated a fixed number of times.

| Workload | Nominal context | Output tokens | Metric | Default cache state |
|---|---|---|---|---|
| `decode-8k` | 8192 | 256 | decode rate, tok/s | `warm` |
| `decode-32k` | 32768 | 256 | decode rate, tok/s | `warm` |
| `prefill-cold-12k` | 12288 | 1 | prefill rate, tok/s | `cold` |
| `ttft-warm-16k` | 16384 | 1 | time to first token, ms | `warm` |
| `sustained` | short fixed prompt | 1024 | decode rate, tok/s | `warm` |
| `prefill-cold-4k` * | 4096 | 1 | prefill rate, tok/s | `cold` |
| `prefill-cold-16k` * | 16384 | 1 | prefill rate, tok/s | `cold` |
| `ttft-warm-8k` * | 8192 | 1 | time to first token, ms | `warm` |
| `ttft-warm-32k` * | 32768 | 1 | time to first token, ms | `warm` |

\* Runs only when it is named with `--workload` or in a matrix. The other five are the default.

`warm` in a workload name means that the model's weights were loaded by a short request before
the measured ones. It does not mean that the prompt was cached.

- **Time to first token (TTFT):** from sending the request to the first generated token, in
  milliseconds.
- **Reasoning tokens** count as generated tokens. Some models stream their reasoning in a
  field of its own before the answer. Those tokens cost the same work and the engine counts
  them as output, so TTFT and the decode rate include them. The record gives the number of
  reasoning events per request and, separately, the median time to the first token of the
  answer itself.
- **Prefill rate:** prompt tokens divided by the time to first token. It is the speed at
  which the engine reads the prompt.
- **Decode rate:** output tokens after the first, divided by the time from the first token
  to the last. It is the speed of the rest of the answer.
- **Prompt size:** prompts are sized in the tokens the engine itself reports, not in words.
  The **target** is the nominal context minus the output tokens minus 64 tokens kept for
  the chat template. A sizing pass before the measurement finds the prompt that meets the
  target. A measured request that reports a prompt outside 98 % to 100 % of the target
  stops the run with an error. A run whose prompt could not be sized, for example because
  the engine reports no token counts, is INVALID with the reason "prompt size unverified".
  The sizing pass samples memory too, but only so that a failure document can show it if the
  engine ends there. Those samples are never part of a record.
- **Prompt text:** prompts are cut from a fixed set of passages written for memfit, 18 of
  English prose and 18 of TypeScript source, in an order that depends on the workload and the
  request. The record holds the digest of the set, the tokens per word and the tokens the chat
  template adds. Records without that digest used random common words. Their numbers are not
  comparable, because the text of a prompt can change how fast an engine is.
- **Prompt cache reuse:** an engine that still holds the start of an earlier prompt skips
  work, and its prefill rate and TTFT look better than they are. Every measured request
  therefore starts differently. If the engine reports more than 64 prompt tokens taken from its
  cache, the workload stops with an error. The 64 tokens are room for the chat template, which
  is the same in every request. An engine that reports no count was not checked, and the record
  says so.
- **Cut prompts and empty answers:** a measured request also stops the workload with an error
  when the engine says that it cut the prompt, or when the answer has no generated token.
- **The engine's own rates** are stored next to memfit's as evidence, with the largest
  difference between the two. They never replace memfit's result, and no limit on the
  difference exists yet.
- **Repetitions:** the number of measured requests. The result is the **median**, the
  minimum, the maximum and the **spread**: (maximum − minimum) / median, in percent. Every
  repetition is kept in the record. The count is fixed before the run and never depends on
  the numbers seen.
- **Sustained drop:** in the `sustained` workload, how much lower the decode rate of the
  last quarter of the answer was than that of the first quarter, in percent.
- **Usable answer:** the time from sending the request to the complete answer.

## 6. Validity

A run either counts or it does not. A run that does not count is recorded as **INVALID**
with its reasons. It is kept, never dropped, and never shown as a result.

Before each workload (**pre-flight**):

| Check | A run counts only if | Status |
|---|---|---|
| Power | the Mac is on AC power | fixed |
| Thermal state | it is `nominal` | fixed |
| Low Power Mode | it is off; a state that cannot be read does not count as off | fixed |
| Available memory | at least 2 GiB is available | provisional (P0-08) |
| Other engines | no other model server holds more than 1 GiB, and the list could be read | provisional (P0-08) |
| Swap at start | no swap is in use | provisional (P0-08) |
| Background load | the 1-minute load average is at most 0.25 per CPU core | provisional (P0-08) |

**Available memory** is free, inactive, speculative and purgeable memory together: what macOS
can hand out without swapping. It is an upper estimate. When it cannot be read, the check uses
free memory, which is never larger.

**Other engines** are found by program name from a fixed list: LM Studio, Ollama,
`llama-server`, llamafile, KoboldCpp, LocalAI, `mlx_lm`, `mlx_vlm`, `llama_cpp` and vLLM. A
program outside the list is not seen, and several servers below 1 GiB each are not flagged.

Before these checks memfit waits, for at most 180 seconds, until the load of the previous
workload has settled and the memory of the previous engine is back, within 512 MiB of what was
available before the first workload (both provisional, P0-08). The wait is recorded. Memory that
does not come back gives a warning, not a reason. `--when-valid` waits longer, until all checks
pass, and then starts the run; when they do not pass in time nothing is measured.

During the run:

- swap use does not change and memory pressure stays `normal` (ADR 0002);
- the thermal state stays `nominal`. The bench asks for it about once a second, but a reading
  is kept for 5 seconds, so a shorter change can be missed. The number of samples in the
  record counts the questions, not the readings;
- every memory sample has its system readings;
- the kernel peak is not above the sampled peak by more than 1 % of it or 64 MiB, whichever is
  larger (provisional, P0-08). An engine of several processes can fail this check without a
  missed spike ([§2](#2-memory-the-cp6-peak));
- the Mac does not sleep. memfit keeps it awake with `caffeinate`, and compares two clocks to
  notice a sleep that happened anyway, for example with a closed lid;
- under `--enforced`, the ballast is in force and stays wired.

About the engine and the prompt:

- the probed engine version lies inside the recipe's version range ([§9](#9-how-an-engine-is-run));
- the engine does not name another model file than the one it was started with. An alias that is
  not a file path proves nothing and is only recorded;
- the prompt size was verified ([§5](#5-workloads-and-speed)).

Two session checks tell measurement noise from a real difference:

- **A/A calibration:** the same recipe, model file and workload are run twice. The
  difference of the two medians, in percent of their mean, must stay within the **A/A
  bound**, 5 % (provisional, P0-08).
- **Canary:** one fixed engine is run again and compared with its reference row. It must
  stay within 5 % (provisional, P0-08). A canary that moved means the machine changed, not
  the engines.

Only one `bench` runs on a machine at a time; a lock file enforces it. Every request has a time
limit of 10 minutes. An engine that a stopped bench left running is ended before the next one
measures.

**Matrix order.** A matrix measures many cells (engine, model file, settings) in one session.
A Mac that warms up during the session makes the later cells slower, so the order is part of
the method. The matrix file chooses it:

| `order` | Sequence for cells A and B, two passes |
|---|---|
| `file` (default) | A A B B |
| `interleaved` | A B A B |
| `shuffled` | every cell once per pass, each pass in its own random order |

The random order follows from a `seed`, which is drawn and logged when the file gives none, so
a session can be repeated in the same order. The A/A calibration and the canary always run
first. A matrix that was stopped continues where it ended. A cell in which the bench or the Mac
itself stopped is not run again unless `--retry-crashed` asks for it.

## 7. Parity

Saving memory is worth nothing if the model answers differently. **Parity** compares the
output of a run with the same engine's own **reference run**: the same model with the file
fully resident (cache state `reference`), at temperature 0, on a fixed set of prompts.

The mode is not chosen by the user. It follows from the run and its reference:

| Mode | Used when | A run passes when |
|---|---|---|
| `bit-exact` | the engine version and every launch argument equal the reference's, and the reference agreed with itself | every token is identical to the reference, and every log-probability where the engine gives them |
| `tolerance` | in every other case | the share of token positions that differ is at most the A/A bound of the reference plus 5 percentage points |

- **A/A bound of the reference:** the share of token positions that differ when the
  reference is run against itself. An engine that is not deterministic has a bound above 0.
- **Agreement tokens:** the length of the identical prefix, the shortest over the prompts.
- **Top-1 agreement:** the share of positions with the same token.
- **KL divergence and perplexity change** are reported only for engines that return
  log-probabilities. They are absent otherwise, never zero.

Parity compares an engine with itself. It says nothing about which engine or which
quantisation answers better.

**Provisional (P0-09):** the 5-point margin of `tolerance`.

## 8. Labels and headlines

| Label | Meaning |
|---|---|
| `enforced` | The budget was enforced with a ballast. |
| `unenforced` | It was not; the figure is the memory that was free. |
| `rss-proxy` | Memory is the resident set size, not `phys_footprint`. |
| `residency-unknown` | The residency of the model file could not be measured. |
| `simulated-16GB` | A larger Mac stood in for a 16 GB Mac. |
| `community` | The row was measured by a contributor on their own Mac. The ranking rule uses it only once it has been reproduced. |
| `phase0` | The row was written before the record format was frozen. |

A **headline** is a number quoted outside its table. Headlines are always relative: engine
X against engine Y, with the same model file, the same budget and the same Mac class. A row
labelled `rss-proxy`, `residency-unknown`, `unenforced`, `simulated-16GB` or `phase0` is
never a headline.

Two rows are **comparable** when they agree on recipe, model file, workload, prompt and
target, output tokens, repetitions, cache state, context length, method version and engine
settings. `bench --compare` compares two sets of rows and lets only the dimension it is asked
for differ:

| Mode | What may differ |
|---|---|
| `strict` | nothing |
| `cross-build` | the build of one engine |
| `cross-machine` | the Mac |
| `cross-budget` | the memory budget |
| `cross-engine` | the engine, its build and its settings |
| `cross-quant` | the model file |

A row without a counterpart fails the comparison. In the last two modes each engine or model
file gets its own prompt length in words, so the rows must agree on the prompt before sizing and
on the target in tokens. `cross-quant` also requires the same architecture and KV cache size.
That can prove that two files hold different models. It cannot prove that they hold the same
one.

A pair fails when the result moves by more than 10 % in either direction, or when a latency grows
by more than 10 % or the CP6 peak by more than 2 % (both provisional, P0-08). A lower peak or
latency never fails. Peaks measured with different tools are shown as not comparable and do not
fail. A failure document takes the place of the row it has no numbers for and fails its pair.

Two commands use the same rules:

- `bench --recheck <dir>` measures the rows of `<dir>` again when another build of their engine
  is installed, and compares old with new. A row whose Mac, macOS, method version or settings
  changed is reported as "not comparable any more" and is not measured.
- `bench --report --thresholds <file>` checks rows against limits you set, for example a decode
  rate per workload or a peak under a cap. A limit without a row that measured it fails.

**The evidence block.** Below its tables the report has one block per row with the values that
decide nothing by themselves: the memory estimate against the measured peak, the kernel peak
against the sampled peak, paging and purgeable memory, the engine's own rates and cached prompt
tokens, the prompt set, and the facts about the Mac and the ballast. A value that the record does
not hold is left out. A row written before these values existed shows "not recorded".

## 9. How an engine is run

Each engine build is a **recipe**: a JSON file with the install hint, the version probe,
the launch arguments, the health check, the API path, the licence, the valid version range
and its sources.

- **Vendor-recommended flags.** The launch arguments are the ones the engine's authors
  recommend for this use in public material: the README, the documentation, `--help`
  output and release notes. Every recipe lists those sources. memfit adds no tuning of its
  own and reads no engine source.
- **One driver for all.** Every engine is started from its recipe, waited for, measured
  over HTTP and stopped in the same way. No engine has a private code path in `bench`.
- **Version range.** A recipe states the engine versions it is valid for. A run with a
  version outside the range is INVALID. A range that is only a description, such as a
  build from a pull request, is recorded as unchecked.
- **No shell.** Arguments are a list with a fixed set of placeholders (`${model}`,
  `${port}`, `${ctx}`, `${capMib}`, `${threads}`). Command substitution is rejected.

The record carries the recipe's digest, the digest of the engine executable and the
probed version, so a row always says which build produced it.

## 10. The ranking rule

`memfit plan --mem N --model <id>` recommends how to run one model file under a budget. It
applies a fixed rule, version `plan/1`, to the committed rows. It starts no engine and uses
no network. In the developer preview the command is not built yet (W1-05).

1. **Eligible rows:** the same Mac class or one with less memory; valid; not `community`
   unless reproduced; a CP6 peak of at most the budget minus 1 GiB; the exact model file
   asked for.
2. **Order:** decode rate at the requested context (higher first), then cold prefill rate
   (higher first), then CP6 peak (lower first), then install effort (a Homebrew formula
   first), then the recipe id.
3. **Outcome**, one of three:
   - **measured:** at least one eligible row; it is shown with its permalink;
   - **interpolated:** a straight line between two measured budgets of the same engine,
     model file and Mac class. It is labelled and never goes beyond the measured range;
   - **no data:** memfit prints the memory estimate from the model file's metadata and the
     exact `bench` command that would produce the missing row.
4. Any engine can win, including one memfit cannot start itself. The printed command is
   that engine's own.
5. The rule never chooses a model. Ranking across models or quantisations needs a measure
   of answer quality and is left to a later rule version.
6. Every plan prints the rule version. Changing the rule needs a new architecture decision.

## 11. Corrections and disputes

If you think a row is wrong, or that your engine is run in a way you do not recommend:

1. Find the row. Every row has an id, a permalink, its raw JSON and the exact command.
2. Read its labels and its validity ([§6](#6-validity), [§8](#8-labels-and-headlines)). An
   INVALID row and a row with a non-headline label are already not used as results.
3. Reproduce it: run the row's command on a Mac of the same class. `bench --dry-run` with
   the same arguments shows what would run without starting an engine.
4. If the engine is started with the wrong arguments, open a pull request that changes its
   recipe in `recipes/<id>.json`. State the engine versions the change applies to and add
   the public source that recommends it to `source`.
5. The gate checks the recipe. A maintainer reviews that the source says what the recipe
   does.
6. After the merge the maintainers measure the affected rows again on the reference Mac.
   There is no fixed turnaround. A record is never edited: the new rows carry the new
   recipe digest and the old rows stay readable under their ids.
7. If the measurement itself is wrong (the metric, a threshold, a workload), open an issue
   that names the row and the section of this document. A change to the method changes
   the method version in every later record, so old and new rows are never compared as
   equals ([§13](#13-method-versions)).
8. The discussion and its outcome are public, in the pull request or the issue.

Engine bugs are reported to the engine's own project, not triaged here.

## 12. Provisional values

| Value | Now | Settled by |
|---|---|---|
| `footprint` agrees with Activity Monitor | within 2 % | P0-08 (X1 calibration) |
| Sampling rate reached on the reference Mac | 10 Hz or faster | P0-08 |
| Eviction reaches a cold file | at most 1 % resident | P0-08 |
| Ballast is wired and not swapped | assumed | P0-08 |
| Minimum available memory at start | 2 GiB | P0-08 |
| Memory another model server may hold | 1 GiB | P0-08 |
| Swap in use at start | 0 | P0-08 |
| Background load per core | 0.25 | P0-08 |
| Settle wait before a workload | at most 180 s | P0-08 |
| Memory of the previous engine counts as back | within 512 MiB of the first value | P0-08 |
| Kernel peak above the sampled peak | the larger of 1 % and 64 MiB | P0-08 |
| Cached prompt tokens in a measured request | at most 64 | P0-08 |
| Engine's own rate against memfit's | recorded, no limit | P0-08 |
| Memory estimate against the measured peak | recorded, no limit | P0-08 |
| Age of a thermal reading | at most 5 s | P0-08 |
| Clock difference that counts as sleep | above 5 s | P0-08 |
| Wait for the engine to name its model | 5 s | P0-08 |
| Comparison: change of the result, growth of a latency | 10 % | P0-08 |
| Comparison: growth of the CP6 peak | 2 % | P0-08 |
| Timing error of the bench client against a simulated engine | within 5 % on a quiet Mac | P0-08 |
| Sampling rate the test with the real macOS tools demands | 9.5 Hz | P0-08 |
| A/A bound | 5 % | P0-08 |
| Canary deviation | 5 % | P0-08 |
| Parity tolerance margin | 5 percentage points | P0-09 (X3 parity runs) |

When a story settles a value, this table and the section that uses it are updated in the
same change, and the method version changes if a result could differ.

## 13. Method versions

`bench --compare` never pairs rows of different method versions.

| Version | Since | What changed |
|---|---|---|
| none | first records | The record names no version. |
| `bench/2` | 2026-12-20 | The record holds its full configuration, and the identities of configuration, run and record are separate. |
| `bench/3` | 2026-12-23 | A sizing pass before the first check sizes prompts in the engine's own tokens, and the record holds the measured prompt size. |
| `bench/4` | 2026-12-30 | Everything listed below. |

`bench/4` changed:

- **What is timed:** reasoning tokens count as generated tokens; prompts come from the passage
  set; a request that reused more than 64 cached tokens, had its prompt cut or gave no token
  stops the workload; four more workloads can be named ([§5](#5-workloads-and-speed)).
- **What makes a row INVALID:** Low Power Mode, another model server in memory, a missed
  footprint peak, sleep, an engine that serves another file and a cap that was not applied. The
  memory minimum applies to available memory instead of free memory ([§6](#6-validity)).
- **What a record holds:** the kernel peak, paging, purgeable memory, the memory estimate, the
  engine's own rates, more facts about the Mac and the ballast, and the `simulated-16GB` label
  ([§2](#2-memory-the-cp6-peak), [§3](#3-the-memory-budget)).
- **What a session does:** failure documents, the matrix orders and the wait for the previous
  engine's memory ([§1](#1-what-a-row-is), [§6](#6-validity)).

These changes were built between 2026-12-26 and 2026-12-30. A record written in those days can
hold some of them and still say `bench/3`.
