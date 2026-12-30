import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { defaultTokenPath, findToken, type FoundToken } from '@memfit/gateway';
import { listModels, partialDownloads, type PartialDownload } from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { gib, printable } from './models.ts';
import {
  lockHolderText,
  readBallast,
  readLock,
  statePaths,
  type Ballast,
  type LockState,
  type StateDeps,
} from './status-state.ts';

export const STATUS_USAGE = [
  'Usage: memfit status [--json]',
  '',
  'Shows what memfit is running and holding: the bench lock, ballast left by a killed bench,',
  'unfinished downloads, the gateway token and the size of the model store. Changes nothing',
  'and makes no outbound call. It says where the token is and never reads it.',
  '',
  'Options:',
  '  --json       Print JSON',
  '  -h, --help   Show this help',
  '',
  'Exits: 0 done, 1 something could not be read, 2 usage.',
  '',
].join('\n');

export type Status = {
  readonly lock: LockState;
  readonly ballast: readonly Ballast[];
  /** `pid` is null for a download that no process continues. */
  readonly downloads: readonly PartialDownload[];
  readonly token: FoundToken;
  readonly store: {
    readonly path: string;
    readonly models: number;
    /** Bytes of the model files in the store, without unfinished downloads. */
    readonly bytes: number;
    /** Imported models: links whose files are not in the store. */
    readonly linked: number;
    readonly linkedBytes: number;
    readonly partialBytes: number;
  };
};

export async function readStatus(deps: StateDeps): Promise<Status> {
  const paths = statePaths(deps.home);
  const lock = await readLock(paths.lock);
  const ballast = await readBallast(paths.run, lock, deps.listProcesses);
  const downloads = await partialDownloads(paths.models);
  const token = await findToken({
    filePath: defaultTokenPath(deps.home),
    ...(deps.security === undefined ? {} : { security: deps.security }),
  });
  const models = await listModels(paths.models);
  const sum = (items: readonly { readonly bytes: number }[]): number =>
    items.reduce((total, { bytes }) => total + bytes, 0);
  const linked = models.filter(({ target }) => target !== null);
  return {
    lock,
    ballast,
    downloads,
    token,
    store: {
      path: paths.models,
      models: models.length,
      bytes: sum(models.filter(({ target }) => target === null)),
      linked: linked.length,
      linkedBytes: sum(linked),
      partialBytes: sum(downloads),
    },
  };
}

/** Where the token is, one phrase per place. */
export function tokenText({ keychain, file, filePath }: FoundToken): string {
  const places = [
    ...(keychain === 'present' ? ['in the Keychain'] : []),
    ...(file === 'present' ? [`in ${filePath}`] : []),
  ];
  const text = places.length === 0 ? 'none' : places.join(' and ');
  return keychain === 'unusable' ? `${text}; the Keychain could not be asked` : text;
}

function downloadText({ id, file, bytes, sizeBytes, pid, ageMs }: PartialDownload): string {
  const size = sizeBytes === null ? gib(bytes) : `${gib(bytes)} of ${gib(sizeBytes)}`;
  const days = Math.floor((ageMs ?? 0) / 86_400_000);
  const state = pid === null ? `interrupted, ${days} days old` : `running, PID ${pid}`;
  return `${id}  ${file}  ${size}, ${state}`;
}

async function statusText({ lock, ballast, downloads, token, store }: Status): Promise<string> {
  const lockText =
    lock.state === 'free'
      ? 'free'
      : lock.state === 'held'
        ? `held by ${await lockHolderText(lock)}`
        : `stale, its bench is gone (${lock.path})`;
  const list = (title: string, items: readonly string[]): string[] =>
    items.length === 0 ? [`${title}: none`] : [`${title}:`, ...items.map((item) => `  ${item}`)];
  const lines = [
    `Bench lock: ${lockText}`,
    ...list(
      'Ballast',
      ballast.map(
        ({ path, bytes, pids, orphaned }) =>
          `${orphaned ? 'orphaned' : 'in use'}  ${path}  ${gib(bytes)}` +
          (pids.length === 0 ? '' : `, PID ${pids.join(', ')}`),
      ),
    ),
    ...list('Downloads', downloads.map(downloadText)),
    `Gateway token: ${tokenText(token)}`,
    `Store: ${store.path}`,
    `  ${store.models - store.linked} downloaded, ${gib(store.bytes)}`,
    `  ${store.linked} imported, ${gib(store.linkedBytes)} outside the store`,
    `  ${gib(store.partialBytes)} in unfinished downloads`,
  ];
  return lines.map((line) => `${printable(line)}\n`).join('');
}

/** JSON that is safe on a terminal: escapes the control characters JSON allows in a string. */
function toJson(value: unknown): string {
  const text = JSON.stringify(value, null, 2).replaceAll(
    /[\x7f-\x9f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${text}\n`;
}

/** `memfit status` with everything it takes from the machine passed in. */
export async function runStatus(
  args: readonly string[],
  io: CliIo,
  deps: StateDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(STATUS_USAGE);
    return EXIT.ok;
  }
  let json: boolean;
  try {
    const { values } = parseArgs({ args: [...args], options: { json: { type: 'boolean' } } });
    json = values.json === true;
  } catch (error) {
    io.stderr(`memfit status: ${(error as Error).message}\n`);
    return EXIT.usage;
  }
  try {
    const status = await readStatus(deps);
    io.stdout(json ? toJson(status) : await statusText(status));
    return EXIT.ok;
  } catch (error) {
    io.stderr(`memfit status: ${printable((error as Error).message)}\n`);
    return EXIT.failure;
  }
}

export const statusCommand: Command = {
  name: 'status',
  summary: 'Show what memfit is running and holding',
  run: (args, io) => runStatus(args, io, { home: homedir() }),
};
