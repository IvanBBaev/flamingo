import { EXIT, type CliIo, type ExitCode } from './command.ts';
import { commands, findCommand } from './registry.ts';
import { VERSION } from './version.ts';

export function helpText(): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  const lines = commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`);
  return [
    `memfit ${VERSION}`,
    '',
    'Usage: memfit <command> [options]',
    '',
    'Commands:',
    ...lines,
    '',
    'Options:',
    '  -h, --help     Show this help',
    '  -v, --version  Print the version',
    '',
  ].join('\n');
}

/** Runs one invocation; `argv` excludes the node binary and script path. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<ExitCode> {
  const [first, ...rest] = argv;
  if (first === undefined) {
    io.stderr(helpText());
    return EXIT.usage;
  }
  if (first === '--version' || first === '-v') {
    io.stdout(`${VERSION}\n`);
    return EXIT.ok;
  }
  if (first === '--help' || first === '-h' || first === 'help') {
    io.stdout(helpText());
    return EXIT.ok;
  }
  const command = findCommand(first);
  if (command === undefined) {
    io.stderr(`memfit: unknown command '${first}'. Run 'memfit --help'.\n`);
    return EXIT.usage;
  }
  return command.run(rest, io);
}
