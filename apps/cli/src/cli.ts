import { forceOffline } from '@memfit/net';
import { EXIT, type CliIo, type ExitCode } from './command.ts';
import { commands, findCommand } from './registry.ts';
import { VERSION, versionInfo } from './version.ts';

export function helpText(): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  const lines = commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`);
  return [
    `memfit ${VERSION}`,
    '',
    'Usage: memfit [--offline] <command> [options]',
    '       memfit help <command>',
    '',
    'Commands:',
    ...lines,
    '',
    'Options:',
    '  --offline      Refuse every network call; goes before the command name',
    '  -h, --help     Show this help',
    '  -v, --version  Print the version; with --json also Node, platform and contracts',
    '',
    'Environment:',
    '  MEMFIT_OFFLINE=1  The same as --offline',
    '',
  ].join('\n');
}

/** Edit distance in which swapping two neighbouring letters is one step. */
function distance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  const at = (i: number, j: number): number => rows[i]?.[j] ?? Infinity;
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    rows.push(row);
    for (let j = 1; j <= b.length; j += 1) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min(
        at(i - 1, j) + 1,
        at(i, j - 1) + 1,
        at(i - 1, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1),
        swapped ? at(i - 2, j - 2) + 1 : Infinity,
      );
    }
  }
  return at(a.length, b.length);
}

/** The command a mistyped name most likely means; undefined when none is close. */
function nearestCommand(typed: string): string | undefined {
  let best: string | undefined;
  let bestDistance = typed.length <= 4 ? 1 : 2;
  for (const name of [...commands.map((command) => command.name), 'help']) {
    const steps = distance(typed.toLowerCase(), name);
    if (steps < bestDistance || (steps === bestDistance && best === undefined)) {
      best = name;
      bestDistance = steps;
    }
  }
  return best;
}

function usageError(io: CliIo, message: string, hint = ''): ExitCode {
  io.stderr(`memfit: ${message}.${hint} Run 'memfit --help'.\n`);
  return EXIT.usage;
}

function unknown(name: string, io: CliIo): ExitCode {
  if (name.startsWith('-')) return usageError(io, `unknown option '${name}'`);
  const nearest = nearestCommand(name);
  const hint = nearest === undefined ? '' : ` Did you mean '${nearest}'?`;
  return usageError(io, `unknown command '${name}'`, hint);
}

/**
 * Runs one invocation; `argv` excludes the node binary and script path. `--offline` counts
 * only before the command name: what follows belongs to the command, or to the program that
 * `memfit hold` starts.
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ExitCode> {
  const variable = env.MEMFIT_OFFLINE ?? '';
  if (!['', '0', '1'].includes(variable)) {
    // Never guess: a user who set it expects no network.
    io.stderr(`memfit: MEMFIT_OFFLINE must be 1 (offline) or 0, not '${variable}'\n`);
    return EXIT.usage;
  }
  let start = 0;
  while (argv[start] === '--offline') start += 1;
  if (variable === '1' || start > 0) forceOffline();

  const [first, ...rest] = argv.slice(start);
  if (first === undefined) {
    io.stderr(helpText());
    return EXIT.usage;
  }
  if (first === '--version' || first === '-v') {
    const extra = rest.find((arg) => arg !== '--json');
    if (extra !== undefined) return usageError(io, `unexpected argument '${extra}'`);
    io.stdout(rest.length > 0 ? `${JSON.stringify(versionInfo(), null, 2)}\n` : `${VERSION}\n`);
    return EXIT.ok;
  }

  let name = first;
  let args: readonly string[] = rest;
  if (first === '--help' || first === '-h' || first === 'help') {
    const [topic, extra] = rest;
    if (topic === undefined || ['--help', '-h', 'help'].includes(topic)) {
      io.stdout(helpText());
      return EXIT.ok;
    }
    if (extra !== undefined) return usageError(io, `unexpected argument '${extra}'`);
    name = topic;
    args = ['--help'];
  }
  const command = findCommand(name);
  if (command === undefined) return unknown(name, io);
  const status = await command.run(args, io);
  // The system keeps only the low 8 bits, so 256 would end as a success.
  if (!Number.isInteger(status) || status < 0 || status > 255) {
    throw new Error(`'${name}' ended with the invalid exit status ${status}`);
  }
  return status;
}
