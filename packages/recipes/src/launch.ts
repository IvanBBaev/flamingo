import { spawn, type ChildProcess } from 'node:child_process';
import type { Recipe } from '@memfit/contracts';
import { RecipeError, expandRecipe, type RecipeValues } from './expand.ts';
import { engineGuard, type EngineGuard } from './guard.ts';

export type LaunchOptions = {
  /** Aborting before the engine is healthy stops it and rejects. */
  signal?: AbortSignal;
  /** Called after installing cleanup handlers, before probing readiness. */
  onSpawn?: (pid: number) => void;
  /** Working directory of the engine process (source builds use a relative argv[0]). */
  cwd?: string;
  /**
   * Ends the engine if this process is interrupted or exits while the engine still runs
   * (default: the process-wide guard).
   */
  guard?: EngineGuard;
};

/** How an engine process ended: one of the two is null, as Node reports them. */
export type ProcessExit = { code: number | null; signal: NodeJS.Signals | null };

/** The engine process ended by itself before it was healthy. */
export class EngineExitError extends RecipeError {
  readonly exit: ProcessExit;
  /** The last 4 KiB of stderr; like `LaunchedEngine.stderrTail()`, to be redacted by the reader. */
  readonly stderrTail: string;

  constructor(message: string, exit: ProcessExit, stderrTail: string) {
    super(message);
    this.exit = exit;
    this.stderrTail = stderrTail;
  }
}

/** A running, healthy engine. `stop()` is idempotent and resolves once the process is gone. */
export type LaunchedEngine = {
  url: string;
  pid: number;
  stop(): Promise<void>;
  /**
   * Resolves when the engine process ends, by itself or through `stop()`; never rejects. The
   * last stderr output can arrive shortly after.
   */
  exited: Promise<ProcessExit>;
  /**
   * The last 4 KiB the engine wrote to stderr so far, also after it exited. The text can hold a
   * home or model path: whoever shows or stores it must redact it first.
   */
  stderrTail(): string;
};

const POLL_MS = 100;
const REQUEST_MS = 1_000;
const STOP_GRACE_MS = 5_000;
const OUTPUT_TAIL = 4_096;
/** How long a failed launch waits for the output of an engine that is already gone. */
const DRAIN_MS = 500;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Keeps the last `OUTPUT_TAIL` bytes; `text` never starts inside a UTF-8 character. */
function byteTail(): { keep(chunk: Buffer): void; text(): string } {
  let tail: Buffer = Buffer.alloc(0);
  let cut = false;
  return {
    keep(chunk) {
      const all = Buffer.concat([tail, chunk]);
      cut ||= all.length > OUTPUT_TAIL;
      tail = Buffer.from(all.subarray(-OUTPUT_TAIL));
    },
    text() {
      let start = 0;
      while (cut && start < 3 && ((tail[start] ?? 0) & 0xc0) === 0x80) start += 1;
      return tail.toString('utf8', start);
    },
  };
}

/** Sends a signal to the engine's process group, so helpers it started go too. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is already gone.
  }
}

function makeStop(child: ChildProcess, exited: Promise<unknown>): () => Promise<void> {
  let stopping: Promise<void> | undefined;
  return () => {
    stopping ??= (async () => {
      signalGroup(child, 'SIGTERM');
      let timer: NodeJS.Timeout | undefined;
      const grace = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), STOP_GRACE_MS);
      });
      const outcome = await Promise.race([exited.then(() => 'exited' as const), grace]);
      clearTimeout(timer);
      if (outcome === 'timeout') {
        signalGroup(child, 'SIGKILL');
        await exited;
      }
    })();
    return stopping;
  };
}

/**
 * Spawns a recipe's launch argv (no shell) and waits until `health.path` answers
 * `health.readyStatus` on 127.0.0.1 within `health.timeoutMs`. On timeout, early exit or abort
 * the engine is stopped and the promise rejects with a `RecipeError`; for an early exit it is an
 * `EngineExitError`, which says how the process ended.
 *
 * From the spawn until the engine exits it is guarded: SIGINT, SIGTERM or the exit of this
 * process ends it too, also while it is still loading the model.
 */
export async function launchRecipe(
  recipe: Recipe,
  values: RecipeValues,
  options: LaunchOptions = {},
): Promise<LaunchedEngine> {
  const { argv, env } = expandRecipe(recipe, values);
  const [command, ...args] = argv;
  if (command === undefined) throw new RecipeError(`${recipe.id}: empty launch argv`);
  options.signal?.throwIfAborted();

  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  // The engine has its own process group, so a Ctrl-C in the terminal does not reach it.
  const unguard =
    child.pid === undefined ? undefined : (options.guard ?? engineGuard).watch(child.pid);
  let output = '';
  const keep = (chunk: Buffer): void => {
    output = (output + chunk.toString('utf8')).slice(-OUTPUT_TAIL);
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const stderr = byteTail();
  child.stderr?.on('data', stderr.keep);

  let exit: ProcessExit | undefined;
  let spawnError: Error | undefined;
  const exited = new Promise<ProcessExit>((resolve) => {
    child.once('exit', (code, signal) => {
      unguard?.();
      exit = { code, signal };
      resolve(exit);
    });
    child.once('error', (error) => {
      spawnError = error;
      // A process that never started emits no 'exit'.
      if (child.pid === undefined) resolve({ code: null, signal: null });
    });
  });
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const stop = makeStop(child, exited);
  const url = `http://127.0.0.1:${values.port}`;
  const healthUrl = `${url}${recipe.health.path}`;
  const deadline = Date.now() + recipe.health.timeoutMs;

  const fail = async (reason: string, ended?: ProcessExit): Promise<never> => {
    await stop();
    // A helper of the engine can hold the pipes open, so the wait has a bound.
    if (ended) await Promise.race([closed, sleep(DRAIN_MS)]);
    const tail = output.trim() === '' ? '' : `\n--- engine output (tail) ---\n${output.trim()}`;
    const message = `${recipe.id}: ${reason}${tail}`;
    throw ended ? new EngineExitError(message, ended, stderr.text()) : new RecipeError(message);
  };

  try {
    if (child.pid !== undefined) options.onSpawn?.(child.pid);
  } catch (error) {
    await stop();
    throw error;
  }
  let lastStatus = 'no answer';
  for (;;) {
    if (spawnError !== undefined && child.pid === undefined) {
      return fail(`cannot start ${command} (${spawnError.message})`);
    }
    if (exit !== undefined) {
      const how = exit.signal === null ? `exit code ${exit.code}` : `signal ${exit.signal}`;
      return fail(`engine exited before it was healthy (${how})`, exit);
    }
    if (options.signal?.aborted) return fail('launch aborted');
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return fail(`not healthy within ${recipe.health.timeoutMs} ms (last: ${lastStatus})`);
    }
    try {
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(Math.min(REQUEST_MS, remaining)),
      });
      await response.body?.cancel();
      if (response.status === recipe.health.readyStatus) {
        if (child.pid === undefined) return fail(`cannot start ${command}`);
        return { url, pid: child.pid, stop, exited, stderrTail: stderr.text };
      }
      lastStatus = `HTTP ${response.status}`;
    } catch {
      // Not listening yet, or the request timed out.
    }
    await Promise.race([sleep(POLL_MS), exited]);
  }
}
