import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  StoreError,
  collectGarbage,
  listModels,
  removeModel,
  type GarbageKind,
  type StoredModel,
} from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';

export const MODELS_USAGE = [
  'Usage: memfit models [ls] [--dir <path>]',
  '       memfit models rm <id> [--dir <path>]',
  '       memfit models gc [--dry-run] [--dir <path>]',
  '',
  'ls  Lists the models in the store (the default).',
  'rm  Removes one model. The file of an imported model stays where it is.',
  'gc  Removes broken links, empty model directories and old unfinished downloads.',
  '',
  'Options:',
  '  --dir <path>   Models directory (default ~/.memfit/models)',
  '  --dry-run      With gc: show what would be removed and remove nothing',
  '  -h, --help     Show this help',
  '',
  'Exits: 0 done, 1 the models directory could not be read or changed, 2 usage or refusal.',
  '',
].join('\n');

/** What `runModels` takes from the machine. */
export type ModelsDeps = { readonly home: string };

/** A wrong or missing argument; exit 2. */
class ModelsUsageError extends Error {
  override readonly name = 'ModelsUsageError';
}

const GARBAGE_LABELS: Readonly<Record<GarbageKind, string>> = {
  'broken-link': 'broken link',
  'empty-model-dir': 'empty model directory',
  'stale-partial': 'unfinished download',
  orphan: 'leftover of a download',
};

export function gib(bytes: number): string {
  return `${(bytes / 2 ** 30).toFixed(2)} GiB`;
}

/** One line of a terminal: file names may hold control characters. */
export function printable(text: string): string {
  return text.replaceAll(/\p{Cc}/gu, '?');
}

/** Rows with aligned columns; the first row is the header. */
export function table(rows: readonly (readonly string[])[]): string {
  const cells = rows.map((row) => row.map(printable));
  const width = (column: number): number =>
    Math.max(...cells.map((row) => (row[column] ?? '').length));
  return cells
    .map(
      (row) =>
        `${row
          .map((cell, column) => cell.padEnd(width(column)))
          .join('  ')
          .trimEnd()}\n`,
    )
    .join('');
}

function parseModelsArgs(args: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: { dir: { type: 'string' }, 'dry-run': { type: 'boolean' } },
    });
  } catch (error) {
    throw new ModelsUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const [action = 'ls', ...rest] = positionals;
  if (action !== 'ls' && action !== 'rm' && action !== 'gc') {
    throw new ModelsUsageError(`unknown subcommand '${action}'; use ls, rm or gc`);
  }
  if (values.dir === '') throw new ModelsUsageError('--dir must not be empty');
  if (values['dry-run'] && action !== 'gc') throw new ModelsUsageError('--dry-run is only for gc');
  if (rest.length !== (action === 'rm' ? 1 : 0)) {
    throw new ModelsUsageError(
      action === 'rm' ? 'name exactly one model to remove' : `${action} takes no model`,
    );
  }
  return { action, id: rest[0] ?? '', dir: values.dir, dryRun: values['dry-run'] === true };
}

function originOf(model: StoredModel): string {
  if (model.target === null) return model.origin;
  return `${model.origin}${model.broken ? ' (broken)' : ''} -> ${model.target}`;
}

/** `memfit models` with everything it takes from the machine passed in. */
export async function runModels(
  args: readonly string[],
  io: CliIo,
  deps: ModelsDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(MODELS_USAGE);
    return EXIT.ok;
  }
  try {
    const parsed = parseModelsArgs(args);
    const dir = parsed.dir ?? join(deps.home, '.memfit', 'models');

    if (parsed.action === 'rm') {
      const { id, removed, freedBytes } = await removeModel(dir, parsed.id);
      for (const path of removed) io.stderr(`removed ${printable(path)}\n`);
      io.stdout(`${id}: freed ${gib(freedBytes)}\n`);
      return EXIT.ok;
    }

    if (parsed.action === 'gc') {
      const garbage = await collectGarbage(dir, { dryRun: parsed.dryRun });
      const verb = parsed.dryRun ? 'would remove' : 'removed';
      for (const { path, kind, bytes } of garbage) {
        io.stdout(`${verb} ${GARBAGE_LABELS[kind]}: ${printable(path)} (${gib(bytes)})\n`);
      }
      const total = garbage.reduce((sum, { bytes }) => sum + bytes, 0);
      const items = garbage.length === 1 ? '1 item' : `${garbage.length} items`;
      io.stdout(`${verb} ${items}, ${gib(total)}\n`);
      return EXIT.ok;
    }

    const models = await listModels(dir);
    if (models.length === 0) {
      io.stderr(`no models in ${dir}; get one with 'memfit pull' or 'memfit import'\n`);
      return EXIT.ok;
    }
    io.stdout(
      table([
        ['ID', 'FILE', 'SIZE', 'QUANT', 'ORIGIN'],
        ...models.map((model) => [
          model.id,
          model.file,
          gib(model.bytes),
          model.summary?.quantisation ?? '-',
          originOf(model),
        ]),
      ]),
    );
    return EXIT.ok;
  } catch (error) {
    if (error instanceof ModelsUsageError || error instanceof StoreError) {
      io.stderr(`memfit models: ${error.message}\n`);
      return error instanceof StoreError && error.code === 'io' ? EXIT.failure : EXIT.usage;
    }
    throw error;
  }
}

export const modelsCommand: Command = {
  name: 'models',
  summary: 'List the models in the local store',
  run: (args, io) => runModels(args, io, { home: homedir() }),
};
