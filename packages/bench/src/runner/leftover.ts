// Engines left behind by a killed bench (P0-60). Every launched engine is noted in the run
// directory with its PID, start time and command line, and the note goes when the engine is gone.
// The next bench, once it holds `bench.lock`, ends what the notes still name. Only a PID from such
// a note is ever looked at or signalled, and only while the live process has the noted start time
// and command line; nothing is found by guessing. PID 0, PID 1 and the bench itself never are.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runCommand, TOOL_PATHS, type RunCommand } from '@memfit/footprint';
import { parseElapsed, pidIsAlive, START_TIME_SLACK_MS } from '../lock/index.ts';

/** File names of engine notes; `.tmp` is one whose writing was cut short. */
const NOTE_PATTERN = /^engine-(\d+)\.json(\.tmp)?$/;

/** What identifies a running process beyond its PID, which the system uses again. */
export type ProcessIdentity = {
  /** Epoch ms, exact to a second (`ps` tells whole seconds). */
  readonly startedAtMs: number;
  /** The command line as `ps` prints it. */
  readonly command: string;
};

export type EngineNote = ProcessIdentity & { readonly pid: number };

/** Every external effect of the notes and the sweep; tests inject fakes. */
export type LeftoverTools = {
  /** The live process `pid`, null when there is none; throws when that cannot be told. */
  readonly identify: (pid: number) => Promise<ProcessIdentity | null>;
  readonly kill: (pid: number, signal: NodeJS.Signals) => void;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly now: () => number;
  readonly ownPid: number;
  /** Time a process gets after SIGTERM, and again after SIGKILL. */
  readonly graceMs: number;
  readonly pollMs: number;
};

/** An engine of a killed bench still runs and could not be ended. */
export class LeftoverEngineError extends Error {
  override readonly name = 'LeftoverEngineError';
  readonly pids: readonly number[];
  constructor(pids: readonly number[], notes: readonly string[]) {
    super(
      `an engine left by a killed bench could not be ended: PID ${pids.join(', ')} ` +
        `(noted in ${notes.join(', ')}); end it by hand and start again`,
    );
    this.pids = pids;
  }
}

/** Asks `ps` about one PID; it never lists other processes. */
export async function identifyProcess(
  pid: number,
  run: RunCommand = runCommand,
  isAlive: (pid: number) => boolean = pidIsAlive,
): Promise<ProcessIdentity | null> {
  const args = ['-ww', '-o', 'etime=', '-o', 'command=', '-p', String(pid)];
  const result = await run(TOOL_PATHS.ps, args);
  const match = /^\s*(\S+)\s+(.*\S)\s*$/.exec(result.stdout);
  const elapsed = result.status === 'ok' && match !== null ? parseElapsed(match[1]!) : null;
  if (elapsed !== null) return { startedAtMs: Date.now() - elapsed * 1000, command: match![2]! };
  if (!isAlive(pid)) return null;
  throw new Error(`cannot identify PID ${pid}: ${result.detail || 'ps told nothing'}`);
}

export function leftoverTools(): LeftoverTools {
  return {
    identify: (pid) => identifyProcess(pid),
    kill: (pid, signal) => void process.kill(pid, signal),
    sleep: (ms) => delay(ms),
    now: () => performance.now(),
    ownPid: process.pid,
    graceMs: 5_000,
    pollMs: 100,
  };
}

function signallable(pid: number, ownPid: number): boolean {
  return Number.isSafeInteger(pid) && pid > 1 && pid !== ownPid;
}

function sameProcess(live: ProcessIdentity | null, note: EngineNote): boolean {
  return (
    live !== null &&
    live.command === note.command &&
    Math.abs(live.startedAtMs - note.startedAtMs) <= START_TIME_SLACK_MS
  );
}

/** A note whose content is complete and names the PID of its file; null for anything else. */
function parseNote(text: string, pid: number): EngineNote | null {
  try {
    const { pid: noted, startedAtMs, command } = JSON.parse(text) as Record<string, unknown>;
    if (noted !== pid || typeof command !== 'string' || command === '') return null;
    if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return null;
    return { pid, startedAtMs, command };
  } catch {
    return null;
  }
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The note of one engine. Failures only warn: a run never fails over its note. */
export type EngineNoteFile = {
  /** Writes the note, or writes it again after the engine changed its command line. */
  write(): void;
  /** Removes the note, unless the noted engine still runs. */
  remove(): Promise<void>;
};

export function engineNote(
  runDir: string,
  pid: number,
  warn: (message: string) => void,
  identify: LeftoverTools['identify'] = identifyProcess,
): EngineNoteFile {
  const path = join(runDir, `engine-${pid}.json`);
  let note: EngineNote | undefined;
  // One step after the other; the launch, whose time is measured, waits for none of them.
  let work = Promise.resolve();
  const then = (what: string, step: () => Promise<void>) => {
    work = work
      .then(step)
      .catch((error: unknown) =>
        warn(`cannot ${what} the note of engine PID ${pid}: ${reasonOf(error)}`),
      );
    return work;
  };
  return {
    write() {
      void then('write', async () => {
        const live = await identify(pid);
        if (live === null || live.command === note?.command) return;
        const next = { pid, ...live };
        await mkdir(runDir, { recursive: true });
        await writeFile(`${path}.tmp`, `${JSON.stringify(next)}\n`, { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        note = next;
      });
    },
    remove: () =>
      then('remove', async () => {
        if (note !== undefined && sameProcess(await identify(pid), note)) return;
        await rm(path, { force: true });
      }),
  };
}

/** Ends the noted process: SIGTERM, a grace period, SIGKILL. False when it still runs. */
async function end(note: EngineNote, tools: LeftoverTools): Promise<boolean> {
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    // Asked again before each signal: the PID may belong to another process by now.
    if (!sameProcess(await tools.identify(note.pid), note)) return true;
    try {
      tools.kill(note.pid, signal);
    } catch {
      // Gone already (ESRCH), or not ours to end (EPERM): the wait below tells them apart.
    }
    const deadline = tools.now() + tools.graceMs;
    while (tools.now() < deadline) {
      if (!sameProcess(await tools.identify(note.pid), note)) return true;
      await tools.sleep(tools.pollMs);
    }
  }
  return !sameProcess(await tools.identify(note.pid), note);
}

/**
 * Ends every engine a note in `runDir` still names, removes the notes and warns about each engine.
 * A PID that now belongs to another process is left alone. Returns the PIDs ended; throws
 * `LeftoverEngineError`, and keeps the note, when an engine cannot be ended or identified.
 * Call it only while holding `bench.lock`.
 */
export async function sweepLeftoverEngines(
  runDir: string,
  warn: (message: string) => void,
  tools: LeftoverTools = leftoverTools(),
): Promise<number[]> {
  const names = await readdir(runDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const ended: number[] = [];
  const left: { pid: number; path: string }[] = [];
  for (const name of names) {
    const match = NOTE_PATTERN.exec(name);
    if (match === null) continue;
    const path = join(runDir, name);
    const pid = Number(match[1]);
    if (match[2] === undefined) {
      const note = parseNote(await readFile(path, 'utf8'), pid);
      if (note === null || !signallable(pid, tools.ownPid)) {
        warn(`ignored an engine note that is not valid: ${path}`);
      } else {
        try {
          const live = await tools.identify(pid);
          if (sameProcess(live, note)) {
            if (!(await end(note, tools))) throw new Error('still running');
            ended.push(pid);
            warn(`ended the engine a killed bench left behind, PID ${pid}`);
          } else if (live !== null) {
            warn(`PID ${pid} is no longer the engine a killed bench noted; left it alone`);
          }
        } catch {
          left.push({ pid, path });
          continue;
        }
      }
    }
    await rm(path, { force: true });
  }
  if (left.length > 0) {
    throw new LeftoverEngineError(
      left.map((l) => l.pid),
      left.map((l) => l.path),
    );
  }
  return ended;
}
