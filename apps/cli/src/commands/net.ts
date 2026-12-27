import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import type { NetCall } from '@memfit/contracts';
import { defaultLogPath, readCallLog, type CallLog } from '@memfit/net';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { table } from './models.ts';

export const NET_USAGE = [
  'Usage: memfit net log [--tail <n>] [--json]',
  '',
  'Shows every outbound call memfit made or refused, oldest first, from',
  '~/.memfit/logs/net.jsonl. Reads the file only; makes no call.',
  '',
  'Options:',
  '  --tail <n>   Show only the last n calls',
  '  --json       Print JSON: {"calls": [...], "invalidLines": [...]}',
  '  -h, --help   Show this help',
  '',
  'Exits: 0 done, 1 the log could not be read or has lines that are not a call, 2 usage.',
  '',
].join('\n');

/** What `runNet` takes from the machine. */
export type NetDeps = {
  readonly home: string;
};

/** A wrong or missing argument; exit 2. */
class NetUsageError extends Error {
  override readonly name = 'NetUsageError';
}

function parseNetArgs(args: readonly string[]): { json: boolean; tail: number | null } {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: { tail: { type: 'string' }, json: { type: 'boolean' } },
    });
  } catch (error) {
    throw new NetUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || positionals[0] !== 'log') {
    throw new NetUsageError("the only subcommand is 'log'; see 'memfit net --help'");
  }
  if (values.tail !== undefined && !/^[1-9]\d{0,14}$/.test(values.tail)) {
    throw new NetUsageError('--tail must be a whole number of 1 or more');
  }
  return {
    json: values.json === true,
    tail: values.tail === undefined ? null : Number(values.tail),
  };
}

function row(call: NetCall): string[] {
  return [
    call.at,
    call.purpose,
    call.outcome,
    call.status === null ? '-' : String(call.status),
    String(call.bytesSent),
    String(call.bytesReceived),
    `${Math.round(call.durationMs)} ms`,
    `${call.method} ${call.scheme}://${call.host}${call.path}`,
  ];
}

const HEADER = ['TIME', 'PURPOSE', 'OUTCOME', 'STATUS', 'SENT', 'RECEIVED', 'DURATION', 'CALL'];

/** JSON that is safe on a terminal: escapes the control characters JSON allows in a string. */
function toJson(value: unknown): string {
  const text = JSON.stringify(value, null, 2).replaceAll(
    /[\x7f-\x9f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${text}\n`;
}

/** `memfit net` with everything it takes from the machine passed in. */
export async function runNet(args: readonly string[], io: CliIo, deps: NetDeps): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(NET_USAGE);
    return EXIT.ok;
  }
  let options;
  try {
    options = parseNetArgs(args);
  } catch (error) {
    if (!(error instanceof NetUsageError)) throw error;
    io.stderr(`memfit net: ${error.message}\n`);
    return EXIT.usage;
  }
  const path = defaultLogPath(deps.home);
  let log: CallLog;
  try {
    log = await readCallLog(path);
  } catch (error) {
    io.stderr(`memfit net: cannot read the call log: ${(error as Error).message}\n`);
    return EXIT.failure;
  }
  const { invalidLines } = log;
  const calls = options.tail === null ? log.calls : log.calls.slice(-options.tail);
  if (options.json) io.stdout(toJson({ calls, invalidLines }));
  else if (calls.length > 0) io.stdout(table([HEADER, ...calls.map(row)]));
  else if (invalidLines.length === 0) io.stderr(`No calls in ${path}\n`);

  if (invalidLines.length === 0) return EXIT.ok;
  const shown = invalidLines.slice(0, 10).join(', ');
  const more = invalidLines.length > 10 ? `, and ${invalidLines.length - 10} more` : '';
  io.stderr(
    `memfit net: the list is incomplete; not a valid call in ${path}: line ${shown}${more}\n`,
  );
  return EXIT.failure;
}

export const netCommand: Command = {
  name: 'net',
  summary: 'Show the log of network calls',
  run: (args, io) => runNet(args, io, { home: homedir() }),
};
