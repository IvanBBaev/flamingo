import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  IMPORT_SOURCES,
  ImportError,
  findImportable,
  importModel,
  sourceRoot,
  type ImportCandidate,
  type ImportSource,
} from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { gib, jsonListing, printable, table } from './models.ts';

export const IMPORT_USAGE = [
  `Usage: memfit import --from <${IMPORT_SOURCES.join('|')}> --list [--json]`,
  `       memfit import --from <${IMPORT_SOURCES.join('|')}> <name> [--dir <path>]`,
  `       memfit import --from <${IMPORT_SOURCES.join('|')}> --all [--dir <path>]`,
  '',
  'Adds GGUF models of another tool to the store as links. Nothing is copied, and nothing in',
  "the other tool's directory changes. The file is read once to record its sha256 for",
  "'memfit models verify'. When that tool deletes a model, the link breaks; 'memfit models gc'",
  'removes it.',
  '',
  'Options:',
  '  --from <source>   The tool that has the models',
  '  --list            Show the models that can be imported and exit',
  '  --json            With --list: print JSON',
  '  --all             Import all of them',
  '  --dir <path>      Models directory (default ~/.memfit/models)',
  '  -h, --help        Show this help',
  '',
  '<name> is a name from --list, or a part of exactly one name.',
  'Exits: 0 done, 1 a directory could not be read or changed, 2 usage or refusal.',
  '',
].join('\n');

/** What `runImport` takes from the machine. */
export type ImportDeps = {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

/** A wrong or missing argument, or a name that is not one model; exit 2. */
class ImportUsageError extends Error {
  override readonly name = 'ImportUsageError';
}

function parseImportArgs(args: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: {
        from: { type: 'string' },
        list: { type: 'boolean' },
        all: { type: 'boolean' },
        json: { type: 'boolean' },
        dir: { type: 'string' },
      },
    });
  } catch (error) {
    throw new ImportUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const source = IMPORT_SOURCES.find((known) => known === values.from);
  if (source === undefined) {
    const known = IMPORT_SOURCES.join(', ');
    throw new ImportUsageError(
      values.from === undefined
        ? `--from is missing; use one of ${known}`
        : `'${values.from}' is not a source; use one of ${known}`,
    );
  }
  if (values.dir === '') throw new ImportUsageError('--dir must not be empty');
  const { list = false, all = false, json = false } = values;
  if (Number(list) + Number(all) + positionals.length !== 1) {
    throw new ImportUsageError('give exactly one of --list, --all and a model name');
  }
  if (json && !list) throw new ImportUsageError('--json is only for --list');
  const [name] = positionals;
  if (name === '') throw new ImportUsageError('the model name must not be empty');
  return { source, list, all, json, name, dir: values.dir };
}

/** The one candidate `name` stands for: its exact name first, then a part of one name. */
function pick(
  candidates: readonly ImportCandidate[],
  name: string,
  source: ImportSource,
): ImportCandidate {
  const exact = candidates.filter((candidate) => candidate.name === name);
  const matches =
    exact.length > 0
      ? exact
      : candidates.filter((candidate) => candidate.name.toLowerCase().includes(name.toLowerCase()));
  const [only] = matches;
  if (only === undefined) {
    throw new ImportUsageError(
      `no model matches '${name}'; 'memfit import --from ${source} --list' shows them`,
    );
  }
  if (matches.length > 1) {
    const lines = matches.map((match) => `\n  ${match.name}  ${printable(match.path)}`);
    throw new ImportUsageError(`'${name}' matches ${matches.length} models:${lines.join('')}`);
  }
  return only;
}

/** `memfit import` with everything it takes from the machine passed in. */
export async function runImport(
  args: readonly string[],
  io: CliIo,
  deps: ImportDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(IMPORT_USAGE);
    return EXIT.ok;
  }
  const failed = (error: unknown): ExitCode => {
    if (error instanceof ImportUsageError || error instanceof ImportError) {
      io.stderr(`memfit import: ${error.message}\n`);
      return error instanceof ImportError && error.code === 'io' ? EXIT.failure : EXIT.usage;
    }
    throw error;
  };
  try {
    const { source, list, all, json, name, dir } = parseImportArgs(args);
    const candidates = await findImportable(source, deps);
    if (candidates.length === 0) {
      const nothing = `no GGUF models of ${source} in ${sourceRoot(source, deps)}`;
      if (name !== undefined) throw new ImportUsageError(nothing);
      io.stderr(`${nothing}\n`);
      if (json) io.stdout(jsonListing([]));
      return EXIT.ok;
    }
    if (json) {
      io.stdout(jsonListing(candidates));
      return EXIT.ok;
    }
    if (list) {
      io.stdout(
        table([
          ['NAME', 'SIZE', 'QUANT', 'PATH'],
          ...candidates.map((candidate) => [
            candidate.name,
            gib(candidate.bytes),
            candidate.summary?.quantisation ?? '-',
            candidate.path,
          ]),
        ]),
      );
      return EXIT.ok;
    }

    const chosen = all ? candidates : [pick(candidates, name ?? '', source)];
    const store = dir ?? join(deps.home, '.memfit', 'models');
    let worst: ExitCode = EXIT.ok;
    for (const candidate of chosen) {
      try {
        const model = await importModel(candidate, { dir: store });
        io.stdout(`${model.id}  ->  ${printable(model.target ?? model.path)}\n`);
      } catch (error) {
        // One model that is refused does not keep the others out.
        const code = failed(error);
        if (worst !== EXIT.failure) worst = code;
      }
    }
    return worst;
  } catch (error) {
    return failed(error);
  }
}

export const importCommand: Command = {
  name: 'import',
  summary: 'Import an existing GGUF file by link',
  run: (args, io) => runImport(args, io, { home: homedir(), env: process.env }),
};
