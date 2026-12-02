# K2 task set

The paired task set of the K2 quality gate (story P0-12). It is consumed by the K2 harness
(P0-11, `research/k2-eval/src/`). The set has 101 TypeScript / Node coding tasks and a
14-task tool-call slice. Every task has three parts: a prompt, a hidden test and a time
limit. All tasks were written from scratch for this repository.

## Layout

```
tasks/
  index.ts          manifest and loader: TASKS, CODING_TASKS, TOOL_CALL_TASKS, getTask,
                    renderMessages, renderTools, extractCode, toToolCalls, harness re-exports
  types.ts          TaskDef / TaskSpec / ToolCall / ToolDefinition
  harness.ts        writeCandidate, runHiddenTest (parent side)
  runner.ts         child-process entry that imports a task and runs its check
  protocol.ts       nonce variable and result-line tag shared by harness and runner
  assert.ts         helpers for hidden tests (eq, fn, ctor, throwsErr, rng, withTempDir, ...)
  verify.test.ts    proves every reference passes and every broken solution fails
  <category>/
    index.ts        `defs`: the category's task definitions, in order
    <id>/
      task.ts       the hidden test: exports `spec` (TaskDef) and `check`
      reference.ts  known-good solution        (reference.json for tool-call tasks)
      broken.ts     plausible near-miss         (broken.json for tool-call tasks)
```

Categories: `strings`, `collections`, `algorithms`, `parsing`, `data-structures`, `async`,
`node-io`, `numeric`, `objects`, and the slice `tool-call`. Two shared files sit beside the
task directories and are not tasks themselves: `async/support.ts` (a fake timer) and
`tool-call/support.ts` (tool schemas and call comparison).

## Task format

`TaskSpec` (from `index.ts`) is a `TaskDef` plus absolute paths:

| Field                                   | Meaning                                                           |
| --------------------------------------- | ----------------------------------------------------------------- |
| `id`                                    | unique, stable, and equal to the directory name                    |
| `title`, `category`, `difficulty`       | `difficulty` is `easy`, `medium` or `hard`                         |
| `kind`                                  | `'module'` (coding) or `'tool-call'` (the slice)                   |
| `prompt`                                | task-specific instruction; `renderMessages` wraps it               |
| `timeLimitMs`                           | wall-clock limit for one hidden-test run, Node start-up included   |
| `entry`, `signature`                    | module tasks: the exported names and their TS declaration          |
| `tools`                                 | tool-call tasks: the offered tools (JSON Schema parameters)        |
| `relDir`, `dir`, `taskFile`             | `<category>/<id>`, its absolute path, and `task.ts`                |
| `reference`, `broken`                   | the two solution files                                             |

The hidden test is the `check` export of `task.ts`. For a module task, `check` receives the
candidate's module namespace. For a tool-call task, it receives the recorded calls. It
resolves on success and throws otherwise. Nothing in `task.ts` is shown to the model except
`spec.prompt`, `spec.signature` and `spec.tools`.

## Running a candidate

```ts
import { getTask, renderMessages, renderTools, extractCode, toToolCalls,
  writeCandidate, runHiddenTest } from './tasks/index.ts';

const task = getTask('str-01-word-wrap');
const reply = await chat({ messages: renderMessages(task), tools: renderTools(task), temperature: 0 });
const answer = task.kind === 'tool-call'
  ? toToolCalls(reply.tool_calls ?? [])   // no tool_calls -> [] (correct for "do not call" tasks)
  : extractCode(reply.content ?? '');
const candidate = await writeCandidate(task, answer);
try {
  const result = await runHiddenTest(task, candidate.path); // { outcome, passed, durationMs, detail }
} finally {
  await candidate.dispose();
}
```

- `renderMessages(task)` returns the system and user messages. Module tasks get the
  signature and shared rules: one ES module, Node built-ins only, erasable TS, no printing.
  Tool-call tasks get a system prompt that also tells the model when not to call.
- `renderTools(task)` returns the OpenAI-compatible `tools` field; it is empty for module
  tasks.
- `extractCode(reply)` takes the longest fenced block, or the whole trimmed reply if there
  is no fence.
- `toToolCalls(raw)` parses each call's `arguments` string. If the string is not valid
  JSON, it is kept as `{ __unparsable__: <string> }`; if it parses to something that is not
  an object, it is kept as `{ __not_an_object__: <value> }`. Either way the call fails its
  check rather than crashing the harness.
- `writeCandidate(task, answer)` writes the candidate into a fresh temp directory. A module
  task becomes `solution.ts` next to a `{"type":"module"}` `package.json`; a tool-call task
  becomes `calls.json`.
- `runHiddenTest(task, path, { timeLimitMs?, cwd? })` accepts any candidate file, including
  the shipped `reference` and `broken` files.

## How the hidden test runs

`runHiddenTest` starts `node runner.ts <task.ts> <candidate>` with `execFile`, using an argv
array and no shell. The working directory is the candidate's directory, `NODE_OPTIONS` is
cleared, and the run has the task's time limit with `SIGKILL` on expiry. Node 22 runs the
`.ts` files natively through type stripping, so there is no build step.

The runner reads the per-run nonce from `K2_RESULT_NONCE` and deletes it before the
candidate loads. It then imports the candidate (or parses and schema-checks `calls.json`),
calls `check`, and prints exactly one line: `K2RESULT <nonce> {"verdict":"pass"|"fail","detail":...}`.
Because the candidate never sees the nonce, it cannot forge a pass by printing a line or
exiting early.

## Scoring

| Outcome   | When                                                                         |
| --------- | ---------------------------------------------------------------------------- |
| `pass`    | the result line says `pass` and the child exits 0                            |
| `fail`    | `check` threw (assertion, missing export, syntax or import error, bad JSON)  |
| `timeout` | the time limit was reached and the child was killed                          |
| `crash`   | no valid result line: early `process.exit`, a hard crash, or output over 4 MB |

Only `pass` counts as passed (`result.passed === true`); the other three all score 0. This
pass/fail bit per task, paired across arms, is the input to McNemar's test. The tool-call
slice (`kind: 'tool-call'`, `TOOL_CALL_TASKS`) is scored the same way but reported
separately from `CODING_TASKS`.

Time limits are 2 to 20 s. They cover Node start-up (about 50 to 100 ms) and leave room
for a correct but unoptimised solution. A few algorithm tasks use inputs large enough that
quadratic solutions time out.

Tool-call checks compare calls as an unordered multiset with object keys sorted. Array
arguments that are sets (labels, notify lists, renames) are sorted first. An extra call, a
missing call, a wrong argument value or an extra argument all fail.

## Determinism and safety

The hidden tests use no network and no wall clock. Async tasks use a fake timer or
explicit deferreds. Randomness is seeded (`rng(seed)`). Filesystem tasks work only inside
`withTempDir`. The same candidate gives the same outcome on every run, except for a
candidate that is itself nondeterministic.

Candidate code runs as a plain Node process with the invoking user's rights. The time limit
and a temp working directory are the only containment, so run untrusted model output on a
machine where that is acceptable.

## Adding a task

1. Create `<category>/<id>/` with `task.ts` (`spec` and `check`), a reference and a broken
   solution. The broken one is a realistic near-miss, such as an off-by-one, a missed edge
   case or the wrong tool, not a stub.
2. Add `spec` to `<category>/index.ts`.
3. Run `pnpm --filter @memfit/k2-eval test`. `verify.test.ts` runs every reference and broken
   solution through `runHiddenTest` and checks the manifest invariants: unique ids that
   match their directory, exactly three files, entry names in the prompt, and limits in
   range.

Do not add a task that is a variant of an existing one: paired tasks that overlap make
their results correlate.
