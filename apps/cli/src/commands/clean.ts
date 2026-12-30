import { lstat, rm, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import {
  BallastSweepError,
  BenchLockBusyError,
  acquireBenchLock,
  defaultCollaborators,
  pidIsAlive,
  type BenchCollaborators,
  type BenchLock,
} from '@memfit/bench';
import { defaultTokenPath, removeToken } from '@memfit/gateway';
import { collectGarbage, pullsInProgress } from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { gib, printable } from './models.ts';
import { lockHolderText, namesIn, readBallast, readLock, statePaths } from './status-state.ts';
import type { StateDeps } from './status-state.ts';
import { readStatus, tokenText, type Status } from './status.ts';

export const CLEAN_USAGE = [
  'Usage: memfit clean [--dry-run]',
  '       memfit clean --all [--yes | --dry-run]',
  '',
  'Removes what memfit left behind: ballast of a killed bench, with the process that holds it',
  'in memory, and what `memfit models gc` removes from the store (broken links, empty model',
  'directories, unfinished downloads older than 7 days). Refuses while a bench or hold runs.',
  '',
  'Options:',
  '  --dry-run    Show what would be removed and remove nothing',
  '  --all        Remove ~/.memfit, the downloaded models included, and the gateway token in',
  '               the Keychain. Asks for the name of the directory first. The file of an',
  '               imported model stays where it is. Refuses while a pull runs, too.',
  '  --yes        With --all: do not ask',
  '  -h, --help   Show this help',
  '',
  'Exits: 0 done, 1 something could not be removed, 2 usage, refusal or not confirmed.',
  '',
].join('\n');

/** What `runClean` takes from the machine. */
export type CleanDeps = StateDeps & {
  readonly sweepBallast: BenchCollaborators['sweepBallast'];
  /** Asks the user for one line; `null` when there is no terminal or no answer. */
  readonly ask: (question: string) => Promise<string | null>;
};

/** A wrong argument, or a reason not to remove anything; exit 2. */
class CleanRefusal extends Error {
  override readonly name = 'CleanRefusal';
}

function parseCleanArgs(args: readonly string[]) {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: {
        all: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        yes: { type: 'boolean' },
      },
    }));
  } catch (error) {
    throw new CleanRefusal((error as Error).message);
  }
  const { all = false, yes = false, 'dry-run': dryRun = false } = values;
  if (yes && !all) throw new CleanRefusal('--yes is only for --all');
  if (yes && dryRun) throw new CleanRefusal('use either --yes or --dry-run');
  return { all, yes, dryRun };
}

/** False when `base` does not exist. A link is refused: its target is not ours to empty. */
async function baseExists(base: string): Promise<boolean> {
  try {
    if ((await lstat(base)).isDirectory()) return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  throw new CleanRefusal(`${base} is not a directory; nothing was removed`);
}

async function refuseLiveBench(lockPath: string): Promise<void> {
  const lock = await readLock(lockPath);
  if (lock.state !== 'held') return;
  throw new CleanRefusal(`a bench is running (${await lockHolderText(lock)}); nothing was removed`);
}

/** Takes `bench.lock`, so that no bench starts while its files are removed. */
async function takeLock(path: string, io: CliIo): Promise<BenchLock> {
  try {
    return await acquireBenchLock({
      path,
      onWarning: (message) => io.stderr(`memfit clean: ${printable(message)}\n`),
    });
  } catch (error) {
    if (!(error instanceof BenchLockBusyError)) throw error;
    // Taken since it was looked at.
    throw new CleanRefusal(`a bench has just started (${path}); nothing was removed`);
  }
}

/** `clean` without `--all`. */
async function cleanLeftovers(io: CliIo, deps: CleanDeps, dryRun: boolean): Promise<ExitCode> {
  const paths = statePaths(deps.home);
  await refuseLiveBench(paths.lock);
  // Taking the lock would create the directory.
  if (!(await baseExists(paths.base))) {
    io.stdout('nothing to remove\n');
    return EXIT.ok;
  }
  const verb = dryRun ? 'would remove' : 'removed';
  let items = 0;
  let total = 0;
  const show = (what: string, path: string, bytes: number): void => {
    items += 1;
    total += bytes;
    io.stdout(`${verb} ${what}: ${printable(path)} (${gib(bytes)})\n`);
  };

  let failed = false;
  const lock = dryRun ? null : await takeLock(paths.lock, io);
  try {
    const ballast = await readBallast(
      paths.run,
      { path: paths.lock, state: 'free', holder: null },
      deps.listProcesses,
    );
    let removed: readonly string[] = ballast.map(({ path }) => path);
    if (!dryRun) {
      try {
        ({ removed } = await deps.sweepBallast(paths.run, () => undefined));
      } catch (error) {
        if (!(error instanceof BallastSweepError)) throw error;
        failed = true;
        io.stderr(`memfit clean: ${printable(error.message)}\n`);
        const left = await namesIn(paths.run);
        removed = removed.filter((path) => !left.includes(basename(path)));
      }
    }
    for (const { path, bytes, pids } of ballast) {
      if (!removed.includes(path)) continue;
      const process = pids.length === 0 ? '' : ` with its process, PID ${pids.join(', ')}`;
      show(`orphaned ballast${process}`, path, bytes);
    }
    for (const { path, kind, bytes } of await collectGarbage(paths.models, { dryRun })) {
      show(kind.replaceAll('-', ' '), path, bytes);
    }
  } finally {
    await lock?.release();
  }
  io.stdout(`${verb} ${items === 1 ? '1 item' : `${items} items`}, ${gib(total)}\n`);
  return failed ? EXIT.failure : EXIT.ok;
}

/** Refuses while something still uses the directory that `--all` removes. */
async function refuseLiveUse(paths: ReturnType<typeof statePaths>): Promise<void> {
  const [pull] = await pullsInProgress(paths.models);
  if (pull !== undefined) {
    throw new CleanRefusal(`a pull of ${pull.id} runs (PID ${pull.pid}); nothing was removed`);
  }
  // A bench notes its engine here. Without the note, the next bench could not end the engine.
  for (const name of await namesIn(paths.run)) {
    const pid = Number(/^engine-(\d+)\.json$/.exec(name)?.[1] ?? 0);
    if (pid > 0 && pidIsAlive(pid)) {
      throw new CleanRefusal(
        `PID ${pid} may be an engine that a killed bench left behind; end it, or delete ` +
          `${join(paths.run, name)} if it is another program. Nothing was removed`,
      );
    }
  }
}

/** What `--all` removes, for the reader who has to confirm it. */
function allText(base: string, exists: boolean, status: Status, dryRun: boolean): string {
  const { store, ballast, token } = status;
  const lines = [dryRun ? 'would remove:' : 'This removes:'];
  if (exists) {
    lines.push(
      `  ${base}`,
      `    ${store.models - store.linked} downloaded models, ${gib(store.bytes)}`,
      `    ${store.linked} links to imported models; their files stay`,
      `    ${gib(store.partialBytes)} in unfinished downloads`,
      ...ballast.map(({ path, pids }) => {
        const process = pids.length === 0 ? '' : ` with its process, PID ${pids.join(', ')}`;
        return `    orphaned ballast ${basename(path)}${process}`;
      }),
    );
  }
  lines.push(`  gateway token: ${tokenText(token)}`);
  return lines.map((line) => `${printable(line)}\n`).join('');
}

/** Removes the directory. The lock goes last, so that no bench starts in between. */
async function removeBase(base: string, lock: BenchLock): Promise<void> {
  for (const name of await namesIn(base)) {
    const path = join(base, name);
    // `rm` removes a link and never follows it.
    if (path !== lock.path) await rm(path, { recursive: true, force: true });
  }
  await lock.release();
  try {
    await rmdir(base);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    throw new Error(`${base} stays: something was written to it meanwhile`, { cause: error });
  }
}

/** `clean --all`. */
async function cleanAll(
  io: CliIo,
  deps: CleanDeps,
  { yes, dryRun }: { readonly yes: boolean; readonly dryRun: boolean },
): Promise<ExitCode> {
  const paths = statePaths(deps.home);
  const exists = await baseExists(paths.base);
  await refuseLiveBench(paths.lock);
  await refuseLiveUse(paths);
  const status = await readStatus(deps);
  if (!exists && status.token.keychain === 'missing') {
    io.stdout('nothing to remove\n');
    return EXIT.ok;
  }
  const text = allText(paths.base, exists, status, dryRun);
  if (dryRun) {
    io.stdout(text);
    return EXIT.ok;
  }
  if (!yes) {
    io.stderr(text);
    const name = basename(paths.base);
    const answer = await deps.ask(`Type ${name} to remove it: `);
    if (answer?.trim() !== name) {
      throw new CleanRefusal(
        `not confirmed, nothing was removed; type ${name} at a terminal, or use --yes`,
      );
    }
  }

  const lock = exists ? await takeLock(paths.lock, io) : null;
  try {
    if (lock !== null) {
      // Looked at again: the answer may have taken a while.
      await refuseLiveUse(paths);
      // Before the token: when a process cannot be ended, everything else stays as it is.
      await deps.sweepBallast(paths.run, () => undefined);
    }
    const token = await removeToken({
      filePath: defaultTokenPath(deps.home),
      ...(deps.security === undefined ? {} : { security: deps.security }),
    });
    if (token.keychain === 'removed') io.stdout('removed the gateway token from the Keychain\n');
    if (lock !== null) {
      await removeBase(paths.base, lock);
      io.stdout(`removed ${printable(paths.base)}\n`);
    }
    if (token.keychain !== 'unusable') return EXIT.ok;
    io.stderr(
      'memfit clean: the Keychain could not be asked; a gateway token may still be in it ' +
        "(service 'memfit-gateway', account 'memfit')\n",
    );
    return EXIT.failure;
  } finally {
    await lock?.release();
  }
}

/** `memfit clean` with everything it takes from the machine passed in. */
export async function runClean(
  args: readonly string[],
  io: CliIo,
  deps: CleanDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(CLEAN_USAGE);
    return EXIT.ok;
  }
  try {
    const { all, yes, dryRun } = parseCleanArgs(args);
    return await (all ? cleanAll(io, deps, { yes, dryRun }) : cleanLeftovers(io, deps, dryRun));
  } catch (error) {
    io.stderr(`memfit clean: ${printable((error as Error).message)}\n`);
    return error instanceof CleanRefusal ? EXIT.usage : EXIT.failure;
  }
}

/** One line from the terminal; Ctrl-C and Ctrl-D give no answer. */
function askTerminal(question: string): Promise<string | null> {
  if (!process.stdin.isTTY) return Promise.resolve(null);
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    terminal.once('close', () => resolve(null));
    terminal.question(question, (answer) => {
      resolve(answer);
      terminal.close();
    });
  });
}

export const cleanCommand: Command = {
  name: 'clean',
  summary: 'Remove what memfit left behind',
  run: (args, io) =>
    runClean(args, io, {
      home: homedir(),
      sweepBallast: defaultCollaborators().sweepBallast,
      ask: askTerminal,
    }),
};
