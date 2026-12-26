import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CatalogueEntry } from '@memfit/contracts';
import {
  CatalogueError,
  StoreError,
  collectGarbage,
  findCatalogue,
  listModels,
  loadCatalogueFile,
  modelInfo,
  removeModel,
  verifyModels,
  type GarbageKind,
  type ModelInfo,
  type StoredModel,
  type VerifiedModel,
} from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';

export const MODELS_USAGE = [
  'Usage: memfit models [ls] [--json] [--dir <path>]',
  '       memfit models info <id> [--json] [--dir <path>]',
  '       memfit models verify [<id>] [--dir <path>]',
  '       memfit models rm <id> [--dir <path>]',
  '       memfit models gc [--dry-run] [--dir <path>]',
  '',
  'ls      Lists the models in the store (the default).',
  'info    Shows the origin, digest, licence and GGUF summary of one model.',
  'verify  Hashes one model, or all of them, and compares each with the digest of the catalogue',
  '        or with the one recorded when it was imported.',
  'rm      Removes one model. The file of an imported model stays where it is.',
  'gc      Removes broken links, empty model directories and old unfinished downloads.',
  '',
  'Options:',
  '  --dir <path>   Models directory (default ~/.memfit/models)',
  '  --json         With ls and info: print JSON',
  '  --dry-run      With gc: show what would be removed and remove nothing',
  '  -h, --help     Show this help',
  '',
  'Exits: 0 done, 1 a model is changed or missing, or a file could not be read or changed,',
  '2 usage or refusal.',
  '',
].join('\n');

/** What `runModels` takes from the machine. */
export type ModelsDeps = {
  readonly home: string;
  /** The shipped catalogue; `info` and `verify` need it. */
  readonly catalogueFile?: string;
};

/** A wrong or missing argument; exit 2. */
class ModelsUsageError extends Error {
  override readonly name = 'ModelsUsageError';
}

const GARBAGE_LABELS: Readonly<Record<GarbageKind, string>> = {
  'broken-link': 'broken link',
  'stale-digest': 'digest of a removed model',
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

/** A `--json` listing. Escapes the control characters that JSON allows in a string. */
export function jsonListing(models: readonly unknown[]): string {
  const text = JSON.stringify({ models }, null, 2).replaceAll(
    /[\x7f-\x9f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${text}\n`;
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

const ACTIONS = ['ls', 'info', 'verify', 'rm', 'gc'] as const;

function parseModelsArgs(args: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new ModelsUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const [name = 'ls', ...rest] = positionals;
  const action = ACTIONS.find((known) => known === name);
  if (action === undefined) {
    throw new ModelsUsageError(`unknown subcommand '${name}'; use ls, info, verify, rm or gc`);
  }
  if (values.dir === '') throw new ModelsUsageError('--dir must not be empty');
  if (values['dry-run'] && action !== 'gc') throw new ModelsUsageError('--dry-run is only for gc');
  if (values.json && action !== 'ls' && action !== 'info') {
    throw new ModelsUsageError('--json is only for ls and info');
  }
  if (action === 'rm' && rest.length !== 1) {
    throw new ModelsUsageError('name exactly one model to remove');
  }
  if (action === 'info' && rest.length !== 1) throw new ModelsUsageError('name exactly one model');
  if (action === 'verify' && rest.length > 1) throw new ModelsUsageError('name at most one model');
  if ((action === 'ls' || action === 'gc') && rest.length > 0) {
    throw new ModelsUsageError(`${action} takes no model`);
  }
  const { dir, json = false, 'dry-run': dryRun = false } = values;
  return { action, id: rest[0], dir, dryRun, json };
}

function originOf(model: StoredModel): string {
  if (model.target === null) return model.origin;
  return `${model.origin}${model.broken ? ' (broken)' : ''} -> ${model.target}`;
}

/** One block of `models info`, one line per fact. */
function infoText(model: ModelInfo): string {
  const { summary, digest, licence } = model;
  const count = (value: number): string => value.toLocaleString('en-US');
  const gguf =
    summary === null
      ? [['gguf', model.broken ? 'the file is missing' : 'not readable as GGUF']]
      : [
          ['architecture', summary.architecture],
          ['quantisation', summary.quantisation ?? 'not named in the file'],
          ['parameters', count(summary.parameterCount)],
          ['context', `${count(summary.trainedContext)} tokens`],
        ];
  return table([
    ['id', model.id],
    ['file', model.file],
    ['path', model.path],
    ['origin', originOf(model)],
    ['size', `${gib(model.bytes)} (${count(model.bytes)} bytes)`],
    ['digest', digest === null ? 'not recorded' : `sha256 ${digest.sha256} (${digest.source})`],
    ['licence', licence === null ? 'not known' : `${licence.id} (${licence.url})`],
    ...gguf,
  ]);
}

/** One line of `models verify`, or two when the digests differ. */
function verifyText({ id, file, status, expected, actual }: VerifiedModel): string {
  const name = `${id}  ${printable(file)}`;
  if (status === 'no-digest') return `no digest recorded  ${name}\n`;
  if (status !== 'changed') return `${status}  ${name}\n`;
  return `changed  ${name}\n  sha256 is ${actual}, expected ${expected?.sha256} (${expected?.source})\n`;
}

/** The shipped catalogue, or a `CatalogueError` when there is none. */
export async function shippedCatalogue(
  file: string | undefined,
): Promise<readonly CatalogueEntry[]> {
  if (file === undefined) {
    throw new CatalogueError('unreadable', 'the model catalogue is missing from this install');
  }
  return loadCatalogueFile(file);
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
      const { id, removed, freedBytes } = await removeModel(dir, parsed.id ?? '');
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

    const nothing = `no models in ${dir}; get one with 'memfit pull' or 'memfit import'\n`;

    if (parsed.action === 'info') {
      const catalogue = await shippedCatalogue(deps.catalogueFile);
      const infos = await modelInfo(dir, parsed.id ?? '', { catalogue });
      io.stdout(parsed.json ? jsonListing(infos) : infos.map(infoText).join('\n'));
      return EXIT.ok;
    }

    if (parsed.action === 'verify') {
      const results = await verifyModels(dir, {
        catalogue: await shippedCatalogue(deps.catalogueFile),
        id: parsed.id,
        // Hashing takes long: each result is shown when it is known.
        onResult: (result) => io.stdout(verifyText(result)),
      });
      if (results.length === 0) io.stderr(nothing);
      const bad = results.some(({ status }) => status === 'changed' || status === 'missing');
      return bad ? EXIT.failure : EXIT.ok;
    }

    const models = await listModels(dir);
    if (models.length === 0) io.stderr(nothing);
    if (parsed.json) {
      io.stdout(jsonListing(models));
      return EXIT.ok;
    }
    if (models.length === 0) return EXIT.ok;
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
    if (error instanceof CatalogueError) {
      io.stderr(`memfit models: ${error.message}\n`);
      return EXIT.failure;
    }
    throw error;
  }
}

export const modelsCommand: Command = {
  name: 'models',
  summary: 'List the models in the local store',
  run: (args, io) => {
    const catalogueFile = findCatalogue();
    return runModels(args, io, {
      home: homedir(),
      ...(catalogueFile === undefined ? {} : { catalogueFile }),
    });
  },
};
