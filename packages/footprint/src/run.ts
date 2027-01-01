// Every process this package starts goes through this file: argv arrays only, never a shell.
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Outcome of one tool run. A missing tool is a value, never an exception. `stdout` is kept on
 * `failed` too, because tools such as `sysctl` print every known name and exit non-zero when
 * one name is unknown.
 */
export type RunResult = {
  readonly status: 'ok' | 'missing' | 'failed';
  readonly stdout: string;
  /** Empty when `ok`; otherwise a one-line reason for warnings. */
  readonly detail: string;
};

/** Runs `file` with `args` (no shell) and collects stdout. */
export type RunCommand = (file: string, args: readonly string[]) => Promise<RunResult>;

const RUN_TIMEOUT_MS = 10_000;

/** The real runner: `execFile` with an argv array and a timeout. */
export const runCommand: RunCommand = (file, args) =>
  new Promise((resolve) => {
    try {
      execFile(
        file,
        [...args],
        { timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve({ status: 'ok', stdout, detail: '' });
            return;
          }
          const code = (error as NodeJS.ErrnoException).code;
          resolve({
            status: code === 'ENOENT' || code === 'EACCES' ? 'missing' : 'failed',
            stdout: typeof stdout === 'string' ? stdout : '',
            detail: `${file}: ${stderr.trim().split('\n')[0] || error.message}`,
          });
        },
      );
    } catch (error) {
      resolve({ status: 'failed', stdout: '', detail: `${file}: ${String(error)}` });
    }
  });

/** A running `footprint --sample` process. */
export type FootprintRecorder = {
  /** Stops sampling and returns the tool's JSON output, or a failure. Never throws. */
  stop(): Promise<RunResult>;
};

/** Starts the long-running `footprint` sampler for `pids` at `intervalMs`. */
export type StartFootprint = (
  path: string,
  pids: readonly number[],
  intervalMs: number,
) => Promise<FootprintRecorder>;

/** Starts the long-running `top` that reads the purgeable memory of `pids`. */
export type StartTop = (
  path: string,
  pids: readonly number[],
  intervalMs: number,
) => Promise<FootprintRecorder>;

const STOP_GRACE_MS = 5_000;

/**
 * Starts `path` and returns a function that ends it with `signal` and waits for the exit.
 * Its standard output is kept only when `output` is `'pipe'`.
 */
function startTool(
  path: string,
  args: readonly string[],
  signal: NodeJS.Signals,
  output: 'pipe' | 'ignore',
) {
  let spawnError: NodeJS.ErrnoException | null = null;
  let stdout = '';
  let stderr = '';
  const child = spawn(path, args, { stdio: ['ignore', output, 'pipe'] });
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    if (stderr.length < 64 * 1024) stderr += chunk;
  });
  const exited = new Promise<void>((resolve) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      spawnError = error;
      resolve();
    });
    child.once('close', () => resolve());
  });
  return async () => {
    // A failed spawn can have no PID before its asynchronous error arrives.
    // Neither the stop signal nor the fallback may target an unstarted tool.
    const running = () =>
      child.pid !== undefined &&
      child.pid > 0 &&
      child.exitCode === null &&
      child.signalCode === null &&
      spawnError === null;
    if (running()) {
      child.kill(signal);
    }
    const timer = setTimeout(() => {
      if (running()) child.kill('SIGKILL');
    }, STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
    const error = spawnError as NodeJS.ErrnoException | null;
    let failure: RunResult | null = null;
    if (error !== null) {
      const status = error.code === 'ENOENT' || error.code === 'EACCES' ? 'missing' : 'failed';
      failure = { status, stdout: '', detail: `${path}: ${error.message}` };
    }
    return { failure, stdout, lastError: stderr.trim().split('\n').at(-1) ?? '' };
  };
}

/**
 * The real recorder: `footprint --sample <s> --noCategories -j <tmp file> <pids…>`. `footprint`
 * writes its JSON only when it ends, so `stop()` sends SIGINT (the tool's documented ctrl-c
 * stop), waits for the exit and reads the file.
 */
export const startFootprint: StartFootprint = async (path, pids, intervalMs) => {
  let dir: string;
  try {
    dir = await mkdtemp(join(tmpdir(), 'memfit-footprint-'));
  } catch (error) {
    return { stop: () => Promise.resolve(failed(`temp dir: ${String(error)}`)) };
  }
  const out = join(dir, 'footprint.json');
  const args = [
    '--sample',
    (intervalMs / 1000).toFixed(3),
    '--noCategories',
    '-j',
    out,
    ...pids.map(String),
  ];
  const end = startTool(path, args, 'SIGINT', 'ignore');
  return {
    async stop() {
      const { failure, lastError } = await end();
      try {
        if (failure !== null) return failure;
        return { status: 'ok', stdout: await readFile(out, 'utf8'), detail: '' };
      } catch {
        return failed(`${path}: no JSON output (${lastError})`);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
};

/**
 * The real reader: one `top -l 0` for the whole run. Starting `top` costs about ten times as
 * much processor time as one more sample of a running one. It writes each sample when it is
 * taken, so SIGTERM, which ends it at once, loses at most the sample in progress.
 */
export const startTop: StartTop = (path, pids, intervalMs) => {
  const args = [
    '-l',
    '0',
    '-s',
    String(Math.max(1, Math.ceil(intervalMs / 1000))),
    '-stats',
    'pid,purg',
    ...pids.flatMap((pid) => ['-pid', String(pid)]),
  ];
  const end = startTool(path, args, 'SIGTERM', 'pipe');
  return Promise.resolve({
    async stop() {
      const { failure, stdout, lastError } = await end();
      if (failure !== null) return failure;
      if (stdout === '') return failed(`${path}: no output (${lastError})`);
      return { status: 'ok', stdout, detail: '' };
    },
  });
};

function failed(detail: string): RunResult {
  return { status: 'failed', stdout: '', detail };
}
