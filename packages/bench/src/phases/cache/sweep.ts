// Recovery of orphaned ballast (ADR 0002 §4, §6). A bench that was killed with SIGKILL, or lost
// power, leaves its filler file and the process that wires it behind. Once the next bench holds
// `bench.lock`, no other bench runs, so every `ballast-*.gguf` in the run directory and every
// process whose command line names one of them is an orphan. They are ended and removed before
// the first pre-flight. A process is only ever signalled when its command line names a filler
// that exists in the run directory; nothing is found by guessing.
import { readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runCommand, TOOL_PATHS, type RunCommand } from '@memfit/footprint';
import { GIB } from './ballast-size.ts';

/** File names of filler files (`ballast-<pid>-<n>.gguf`, see `placeBallast`). */
export const BALLAST_FILE_PATTERN = /^ballast-.*\.gguf$/;

/** One running process, as `ps` lists it. */
export type ListedProcess = { readonly pid: number; readonly command: string };

/** A filler file left behind, with the processes whose command line names it. */
export type Orphan = {
  readonly path: string;
  readonly bytes: number;
  readonly pids: readonly number[];
};

/** Every external effect of the sweep; tests inject fakes. */
export type SweepTools = {
  /** Filler-like files of a directory with their sizes; a missing directory is empty. */
  readonly listFiles: (dir: string) => Promise<readonly { name: string; bytes: number }[]>;
  /** Every process of the machine with its full command line. */
  readonly listProcesses: () => Promise<readonly ListedProcess[]>;
  /** Sends `signal` to `pid`; throws like `process.kill`. */
  readonly kill: (pid: number, signal: NodeJS.Signals) => void;
  /** Removes a file; a missing file is not an error. */
  readonly removeFile: (path: string) => Promise<void>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly warn: (message: string) => void;
  /** The bench process itself; never signalled. */
  readonly ownPid: number;
  /** How long a process has after SIGTERM, and after SIGKILL, to be gone. */
  readonly graceMs: number;
  readonly killWaitMs: number;
  readonly pollMs: number;
};

/** A process that names a filler could not be ended; its file stays. */
export class BallastSweepError extends Error {
  override readonly name = 'BallastSweepError';
  readonly pids: readonly number[];
  constructor(pids: readonly number[], files: readonly string[]) {
    super(
      `cannot end the orphaned ballast process${pids.length === 1 ? '' : 'es'} ` +
        `PID ${pids.join(', ')}; ${files.join(', ')} stays. End ${pids.length === 1 ? 'it' : 'them'} ` +
        'and run the bench again',
    );
    this.pids = pids;
  }
}

export type SweepResult = {
  /** Filler files removed. */
  readonly removed: readonly string[];
  readonly bytesFreed: number;
  /** Processes ended. */
  readonly ended: readonly number[];
};

/** The run directory that belongs to a lock: `<home>/.memfit/run` beside `bench.lock`. */
export function ballastRunDir(lockPath: string): string {
  return join(dirname(lockPath), 'run');
}

/** True when `command` names `path` as a whole argument (or as the value of `--flag=`). */
export function namesFile(command: string, path: string): boolean {
  for (let at = command.indexOf(path); at !== -1; at = command.indexOf(path, at + 1)) {
    const before = at === 0 ? ' ' : command[at - 1];
    const after = command[at + path.length];
    if ((before === ' ' || before === '=') && (after === undefined || after === ' ')) return true;
  }
  return false;
}

/** PID 0 and 1, the bench itself and a bad number are never signalled. */
function signallable(pid: number, ownPid: number): boolean {
  return Number.isSafeInteger(pid) && pid > 1 && pid !== ownPid;
}

/** Every filler in `runDir` and the processes that name it. Changes nothing. */
export async function findOrphans(runDir: string, tools: SweepTools): Promise<Orphan[]> {
  const files = (await tools.listFiles(runDir)).filter((file) =>
    BALLAST_FILE_PATTERN.test(file.name),
  );
  if (files.length === 0) return [];
  const processes = await tools.listProcesses();
  return files.map((file) => {
    const path = join(runDir, file.name);
    const pids = processes
      .filter((p) => signallable(p.pid, tools.ownPid) && namesFile(p.command, path))
      .map((p) => p.pid);
    return { path, bytes: file.bytes, pids: [...new Set(pids)].sort((a, b) => a - b) };
  });
}

/** The PIDs of `pids` that still run with a command line naming their filler. */
async function stillRunning(orphans: readonly Orphan[], tools: SweepTools): Promise<Set<number>> {
  const processes = await tools.listProcesses();
  const left = new Set<number>();
  for (const orphan of orphans) {
    for (const pid of orphan.pids) {
      if (processes.some((p) => p.pid === pid && namesFile(p.command, orphan.path))) left.add(pid);
    }
  }
  return left;
}

/** Sends `signal` to each PID that may be signalled. */
function signalAll(pids: Iterable<number>, signal: NodeJS.Signals, tools: SweepTools): void {
  for (const pid of pids) {
    if (!signallable(pid, tools.ownPid)) continue;
    try {
      tools.kill(pid, signal);
    } catch {
      // Gone already (ESRCH), or not ours to end (EPERM): the wait below tells them apart.
    }
  }
}

async function waitGone(
  orphans: readonly Orphan[],
  pending: Set<number>,
  timeoutMs: number,
  tools: SweepTools,
): Promise<Set<number>> {
  const deadline = tools.now() + timeoutMs;
  let left = pending;
  for (;;) {
    const running = await stillRunning(orphans, tools);
    left = new Set([...left].filter((pid) => running.has(pid)));
    if (left.size === 0 || tools.now() >= deadline) return left;
    await tools.sleep(tools.pollMs);
  }
}

/**
 * Ends every orphaned ballast process (SIGTERM, a grace period, then SIGKILL), waits until it is
 * gone, removes the filler files and warns with the count and the bytes freed. Throws
 * `BallastSweepError` when a process cannot be ended; the files it names stay.
 * Call it only while holding `bench.lock`.
 */
export async function sweepOrphanedBallast(
  runDir: string,
  tools: SweepTools,
): Promise<SweepResult> {
  const orphans = await findOrphans(runDir, tools);
  if (orphans.length === 0) return { removed: [], bytesFreed: 0, ended: [] };
  const all = new Set(orphans.flatMap((orphan) => orphan.pids));
  let left = new Set<number>();
  if (all.size > 0) {
    signalAll(all, 'SIGTERM', tools);
    left = await waitGone(orphans, all, tools.graceMs, tools);
    if (left.size > 0) {
      signalAll(left, 'SIGKILL', tools);
      left = await waitGone(orphans, left, tools.killWaitMs, tools);
    }
  }
  const removed: string[] = [];
  const kept: string[] = [];
  let bytesFreed = 0;
  for (const orphan of orphans) {
    if (orphan.pids.some((pid) => left.has(pid))) {
      kept.push(orphan.path);
      continue;
    }
    await tools.removeFile(orphan.path);
    removed.push(orphan.path);
    bytesFreed += orphan.bytes;
  }
  const ended = [...all].filter((pid) => !left.has(pid)).sort((a, b) => a - b);
  if (removed.length > 0) {
    tools.warn(
      `removed ${removed.length} orphaned ballast file${removed.length === 1 ? '' : 's'} ` +
        `(${(bytesFreed / GIB).toFixed(2)} GiB freed, ${bytesFreed} bytes)` +
        (ended.length > 0
          ? ` and ended ${ended.length === 1 ? 'its process' : 'their processes'} PID ${ended.join(', ')}`
          : ''),
    );
  }
  if (left.size > 0) {
    throw new BallastSweepError(
      [...left].sort((a, b) => a - b),
      kept,
    );
  }
  return { removed, bytesFreed, ended };
}

/** `ps -A -ww -o pid= -o command=` output as processes; lines that do not parse are skipped. */
export function parseProcessList(stdout: string): ListedProcess[] {
  const processes: ListedProcess[] = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    processes.push({ pid: Number(match[1]), command: match[2] ?? '' });
  }
  return processes;
}

/** Every process of the machine with its full command line. Changes nothing. */
export async function listProcesses(run: RunCommand = runCommand): Promise<ListedProcess[]> {
  const result = await run(TOOL_PATHS.ps, ['-A', '-ww', '-o', 'pid=', '-o', 'command=']);
  if (result.status !== 'ok') throw new Error(`cannot list processes: ${result.detail}`);
  return parseProcessList(result.stdout);
}

async function listFillerFiles(dir: string): Promise<{ name: string; bytes: number }[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: { name: string; bytes: number }[] = [];
  for (const name of names) {
    if (!BALLAST_FILE_PATTERN.test(name)) continue;
    const info = await stat(join(dir, name)).catch(() => null);
    if (info?.isFile() === true) files.push({ name, bytes: info.size });
  }
  return files;
}

/** The real sweep tools: `ps`, `process.kill`, files under the run directory. */
export function realSweepTools(
  options: { readonly warn?: (message: string) => void; readonly run?: RunCommand } = {},
): SweepTools {
  const { run } = options;
  return {
    listFiles: listFillerFiles,
    listProcesses: () => listProcesses(run),
    kill: (pid, signal) => {
      process.kill(pid, signal);
    },
    removeFile: (path) => rm(path, { force: true }),
    sleep: (ms) => delay(ms),
    now: () => performance.now(),
    warn: options.warn ?? ((message) => process.stderr.write(`memfit bench: ${message}\n`)),
    ownPid: process.pid,
    graceMs: 5_000,
    killWaitMs: 5_000,
    pollMs: 100,
  };
}
