// What memfit holds on this Mac, read without changing it. Shared by `status` and `clean`.
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  LOCK_WRITE_GRACE_MS,
  START_TIME_SLACK_MS,
  ballastRunDir,
  defaultLockPath,
  findOrphans,
  parseLockHolder,
  pidIsAlive,
  psProcessName,
  psProcessStart,
  systemBootTime,
  type LockHolder,
  type Orphan,
  type SweepTools,
} from '@memfit/bench';
import { TOOL_PATHS, runCommand } from '@memfit/footprint';
import type { SecurityRunner } from '@memfit/gateway';

/** What both commands take from the machine. */
export type StateDeps = {
  readonly home: string;
  /** Every running process with its command line; default `ps`. */
  readonly listProcesses?: SweepTools['listProcesses'];
  /** Runs the macOS `security` CLI; default the real one. */
  readonly security?: SecurityRunner;
};

/** The paths under `<home>/.memfit` that the commands look at. */
export function statePaths(home: string) {
  const lock = defaultLockPath(home);
  const base = join(home, '.memfit');
  return { base, lock, run: ballastRunDir(lock), models: join(base, 'models') };
}

export type LockState = {
  readonly path: string;
  /** `stale`: the file is there and its bench is gone; the next bench takes it over. */
  readonly state: 'free' | 'held' | 'stale';
  /** `null` when the lock is free, or when its file cannot be parsed. */
  readonly holder: LockHolder | null;
};

/** Whether the process that wrote the lock is gone, by the rules `acquireBenchLock` goes by. */
async function holderIsGone({ pid, startedAt }: LockHolder): Promise<boolean> {
  const started = Date.parse(startedAt);
  const boot = systemBootTime();
  if (boot !== null && started < boot - START_TIME_SLACK_MS) return true;
  if (pid === process.pid) return false;
  if (!pidIsAlive(pid)) return true;
  const processStart = await psProcessStart(pid);
  return processStart !== null && processStart > started + START_TIME_SLACK_MS;
}

/** Who holds `bench.lock`. Never takes over a stale lock. */
export async function readLock(path: string): Promise<LockState> {
  let text: string;
  let mtimeMs: number;
  try {
    text = await readFile(path, 'utf8');
    ({ mtimeMs } = await stat(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { path, state: 'free', holder: null };
  }
  const holder = parseLockHolder(text);
  const gone =
    holder === null ? Date.now() - mtimeMs >= LOCK_WRITE_GRACE_MS : await holderIsGone(holder);
  return { path, state: gone ? 'stale' : 'held', holder };
}

/** `PID 42 (node) since <time>` for a lock, as far as it is known. */
export async function lockHolderText({ holder }: LockState): Promise<string> {
  if (holder === null) return 'an unknown process';
  const name = await psProcessName(holder.pid);
  return `PID ${holder.pid}${name === null ? '' : ` (${name})`} since ${holder.startedAt}`;
}

async function psProcesses(): Promise<{ pid: number; command: string }[]> {
  const result = await runCommand(TOOL_PATHS.ps, ['-A', '-ww', '-o', 'pid=', '-o', 'command=']);
  if (result.status !== 'ok') throw new Error(`cannot list processes: ${result.detail}`);
  return result.stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    return match === null ? [] : [{ pid: Number(match[1]), command: match[2] ?? '' }];
  });
}

/** The names in a directory; none when it does not exist. */
export async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

const readOnly = (): never => {
  throw new Error('a listing changes nothing');
};

/** Tools for `findOrphans` alone: whatever would signal a process or remove a file throws. */
function listingTools(listProcesses: SweepTools['listProcesses'] = psProcesses): SweepTools {
  return {
    listFiles: async (dir) => {
      const files: { name: string; bytes: number }[] = [];
      for (const name of await namesIn(dir)) {
        const info = await stat(join(dir, name)).catch(() => null);
        if (info?.isFile() === true) files.push({ name, bytes: info.size });
      }
      return files;
    },
    listProcesses,
    kill: readOnly,
    removeFile: readOnly,
    sleep: readOnly,
    now: readOnly,
    warn: readOnly,
    ownPid: process.pid,
    graceMs: 0,
    killWaitMs: 0,
    pollMs: 0,
  };
}

export type Ballast = Orphan & {
  /** False for the ballast of the bench that holds the lock. */
  readonly orphaned: boolean;
};

/** The filler files in the run directory. Their names hold the PID of the bench that made them. */
export async function readBallast(
  runDir: string,
  lock: LockState,
  listProcesses?: SweepTools['listProcesses'],
): Promise<Ballast[]> {
  const inUse = (path: string): boolean =>
    lock.state === 'held' &&
    (lock.holder === null || basename(path).startsWith(`ballast-${lock.holder.pid}-`));
  const fillers = await findOrphans(runDir, listingTools(listProcesses));
  return fillers.map((filler) => ({ ...filler, orphaned: !inUse(filler.path) }));
}
