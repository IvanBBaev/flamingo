// Runs a task's hidden test against any candidate file, in a child process under the task's
// time limit. Argv arrays only, never a shell.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NONCE_ENV, RESULT_TAG, type RunnerLine } from './protocol.ts';
import type { TaskSpec, ToolCall } from './types.ts';

const RUNNER = join(import.meta.dirname, 'runner.ts');

/**
 * `pass`: the hidden test accepted the candidate. Every other outcome scores as a fail:
 * `fail` (an assertion or a thrown error), `timeout` (the time limit was hit) and `crash`
 * (the child ended without a valid result line, e.g. a syntax error or `process.exit`).
 */
export type Outcome = 'pass' | 'fail' | 'timeout' | 'crash';

export type RunResult = {
  readonly taskId: string;
  readonly outcome: Outcome;
  /** True only for `pass`; the K2 pass/fail bit. */
  readonly passed: boolean;
  readonly durationMs: number;
  /** Assertion message, or the tail of stderr for a crash. */
  readonly detail: string;
};

export type RunOptions = {
  /** Overrides the task's own limit (tests of the harness itself use this). */
  readonly timeLimitMs?: number;
  /** Working directory of the child; defaults to the candidate's directory. */
  readonly cwd?: string;
};

/** A candidate written to its own temporary directory; `dispose` removes the directory. */
export type CandidateFile = {
  readonly path: string;
  dispose(): Promise<void>;
};

/**
 * Writes a model answer as a candidate file: `solution.ts` (module tasks, beside a
 * `package.json` that marks it as an ES module) or `calls.json` (tool-call tasks).
 */
export async function writeCandidate(
  task: TaskSpec,
  answer: string | readonly ToolCall[],
): Promise<CandidateFile> {
  const dir = await mkdtemp(join(tmpdir(), `k2-cand-${task.id}-`));
  let path: string;
  if (task.kind === 'tool-call') {
    if (typeof answer === 'string') throw new TypeError(`${task.id} expects tool calls`);
    path = join(dir, 'calls.json');
    await writeFile(path, `${JSON.stringify(answer, null, 2)}\n`);
  } else {
    if (typeof answer !== 'string') throw new TypeError(`${task.id} expects source code`);
    await writeFile(join(dir, 'package.json'), '{ "type": "module" }\n');
    path = join(dir, 'solution.ts');
    await writeFile(path, answer);
  }
  return { path, dispose: () => rm(dir, { recursive: true, force: true }) };
}

function parseResult(stdout: string, nonce: string): RunnerLine | undefined {
  const prefix = `${RESULT_TAG} ${nonce} `;
  const line = stdout.split('\n').find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) return undefined;
  try {
    const parsed = JSON.parse(line.slice(prefix.length)) as RunnerLine;
    return parsed.verdict === 'pass' || parsed.verdict === 'fail' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Runs the hidden test of `task` against the candidate at `candidatePath`. */
export function runHiddenTest(
  task: TaskSpec,
  candidatePath: string,
  options: RunOptions = {},
): Promise<RunResult> {
  const nonce = randomUUID();
  const limit = options.timeLimitMs ?? task.timeLimitMs;
  const started = performance.now();
  const args = ['--disable-warning=ExperimentalWarning', RUNNER, task.taskFile, candidatePath];
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      {
        cwd: options.cwd ?? join(candidatePath, '..'),
        env: { ...process.env, [NONCE_ENV]: nonce, NODE_OPTIONS: '' },
        timeout: limit,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const durationMs = Math.round(performance.now() - started);
        const done = (outcome: Outcome, detail: string): void =>
          resolve({ taskId: task.id, outcome, passed: outcome === 'pass', durationMs, detail });
        if (error !== null && error.killed === true) {
          if (durationMs >= limit) done('timeout', `exceeded ${limit} ms`);
          else done('crash', 'killed: output over the buffer limit');
          return;
        }
        const line = parseResult(stdout, nonce);
        const code = error === null ? 0 : error.code;
        if (line === undefined) {
          done('crash', `exit ${String(code)}: ${stderr.slice(-2000)}`);
        } else if (line.verdict === 'pass' && code === 0) {
          done('pass', '');
        } else {
          done('fail', line.detail);
        }
      },
    );
  });
}
