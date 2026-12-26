import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { CatalogueEntry } from '@memfit/contracts';
import {
  CatalogueError,
  FreeSpaceError,
  MODEL_HOST,
  PullError,
  checkFreeSpace,
  findCatalogue,
  pullModel,
  type PullTarget,
} from '@memfit/models';
import { NetRefusedError, createNetClient, type NetClient } from '@memfit/net';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { jsonListing, shippedCatalogue } from './models.ts';

export const PULL_USAGE = [
  'Usage: memfit pull <id> [options]',
  '       memfit pull --list [--json]',
  '       memfit pull hf:<owner>/<repo>@<revision>/<file.gguf> --allow-unverified [options]',
  '',
  'Downloads a model, verifies its sha256 and stores it as <dir>/<id>/<file>. An interrupted',
  'download continues when the same command runs again.',
  '',
  'Options:',
  '  --list               Show the catalogue and exit',
  '  --json               With --list: print JSON',
  '  --dir <path>         Models directory (default ~/.memfit/models)',
  '  --offline            Refuse every network call',
  '  --allow-unverified   Allow a model that is not in the catalogue',
  '  --sha256 <hex>       Expected sha256 of an unverified model',
  '  -h, --help           Show this help',
  '',
  'The revision of an unverified model is a full commit hash (40 hex digits).',
  'Exits: 0 done, 1 the download or its verification failed, 2 usage or refusal.',
  '',
].join('\n');

/** What `runPull` takes from the machine; tests replace all of it. */
export type PullDeps = {
  readonly home: string;
  readonly createClient: (offline: boolean) => NetClient;
  /** Default: the site the catalogue models are published on. */
  readonly baseUrl?: string;
  /** The shipped catalogue; a model outside it needs `--allow-unverified`. */
  readonly catalogueFile?: string;
  /** Default: refuse a download that leaves too little free space. */
  readonly guard?: (bytes: number, dir: string) => Promise<void>;
};

/** A wrong or missing argument, or a refusal that names the flag to use; exit 2. */
class PullUsageError extends Error {
  override readonly name = 'PullUsageError';
}

const GIB = 2 ** 30;
const PROGRESS_STEP_PCT = 5;

function gib(bytes: number): string {
  return `${(bytes / GIB).toFixed(2)} GiB`;
}

function parsePullArgs(args: readonly string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: {
        list: { type: 'boolean' },
        json: { type: 'boolean' },
        dir: { type: 'string' },
        offline: { type: 'boolean' },
        'allow-unverified': { type: 'boolean' },
        sha256: { type: 'string' },
      },
    });
  } catch (error) {
    throw new PullUsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  for (const name of ['dir', 'sha256'] as const) {
    if (values[name] === '') throw new PullUsageError(`--${name} must not be empty`);
  }
  if (values.json && !values.list) throw new PullUsageError('--json is only for --list');
  const [spec] = positionals;
  if (values.list ? positionals.length > 0 : positionals.length !== 1) {
    throw new PullUsageError(values.list ? '--list takes no model' : 'name exactly one model');
  }
  if (values.sha256 !== undefined) {
    if (!values['allow-unverified'] || !spec?.startsWith('hf:')) {
      throw new PullUsageError('--sha256 is only for an hf: model with --allow-unverified');
    }
    if (!/^[0-9a-f]{64}$/i.test(values.sha256)) {
      throw new PullUsageError('--sha256 must be 64 hex digits');
    }
  }
  return { values, spec };
}

/** `hf:<owner>/<repo>@<revision>/<path/to/file.gguf>` as a pull target without a size. */
function unverifiedTarget(spec: string, sha256: string | undefined): PullTarget {
  const match = /^hf:([^/@]+\/[^/@]+)@([^/]+)\/(.+\.gguf)$/.exec(spec);
  const [, repo, revision, file] = match ?? [];
  if (repo === undefined || revision === undefined || file === undefined) {
    throw new PullUsageError(
      `'${spec}' is not of the form hf:<owner>/<repo>@<revision>/<file.gguf>`,
    );
  }
  if (!/^[0-9a-f]{40}$/.test(revision)) {
    throw new PullUsageError(
      `'${revision}' is not a full commit hash (40 lower-case hex digits); a branch or a tag can change`,
    );
  }
  // The whole path, not only the file name: two folders may hold files of the same name.
  const stem = file.slice(0, -'.gguf'.length);
  const slug = `${repo}-${revision.slice(0, 12)}-${stem}`
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]/g, '-');
  return {
    id: `unverified-${slug}`,
    source: { kind: 'huggingface', repo, revision, file },
    ...(sha256 === undefined ? {} : { sha256: sha256.toLowerCase() }),
  };
}

function catalogueTable(entries: readonly CatalogueEntry[]): string {
  const rows = [
    ['ID', 'NAME', 'QUANTISATION', 'SIZE', 'LICENCE'],
    ...entries.map((entry) => [
      entry.id,
      entry.name,
      entry.quantisation,
      gib(entry.sizeBytes),
      entry.licence,
    ]),
  ];
  const width = (column: number): number =>
    Math.max(...rows.map((row) => (row[column] ?? '').length));
  return rows
    .map(
      (row) =>
        `${row
          .map((cell, column) => cell.padEnd(width(column)))
          .join('  ')
          .trimEnd()}\n`,
    )
    .join('');
}

/** Prints a line for every 5 % (every GiB when the size is unknown) that was passed. */
function progressPrinter(io: CliIo): (done: number, total: number | null) => void {
  let last = 0;
  return (done, total) => {
    const step =
      total === null
        ? Math.floor(done / GIB)
        : Math.floor((done / total) * (100 / PROGRESS_STEP_PCT));
    if (step <= last) return;
    last = step;
    io.stderr(
      total === null
        ? `  ${gib(done)}\n`
        : `  ${String(step * PROGRESS_STEP_PCT).padStart(3)} %  ${gib(done)} of ${gib(total)}\n`,
    );
  };
}

/** `memfit pull` with everything it takes from the machine passed in. */
export async function runPull(
  args: readonly string[],
  io: CliIo,
  deps: PullDeps,
): Promise<ExitCode> {
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(PULL_USAGE);
    return EXIT.ok;
  }
  try {
    const { values, spec = '' } = parsePullArgs(args);
    const catalogue = () => shippedCatalogue(deps.catalogueFile);
    if (values.list) {
      const entries = await catalogue();
      io.stdout(values.json ? jsonListing(entries) : catalogueTable(entries));
      return EXIT.ok;
    }

    const unverified = spec.startsWith('hf:');
    let target: PullTarget;
    if (unverified) {
      target = unverifiedTarget(spec, values.sha256);
      if (!values['allow-unverified']) {
        throw new PullUsageError(
          `'${spec}' is not a catalogue model; --allow-unverified downloads it anyway`,
        );
      }
      io.stderr(
        `warning: memfit has not checked the licence or the content of this model.\n` +
          `Read the licence on the model page: ${MODEL_HOST}/${target.source.repo}\n` +
          `File: ${target.source.file}\n`,
      );
    } else {
      const entry = (await catalogue()).find((model) => model.id === spec);
      if (entry === undefined) {
        throw new PullUsageError(
          `'${spec}' is not in the catalogue; 'memfit pull --list' shows it. ` +
            'For another model use hf:<owner>/<repo>@<revision>/<file.gguf> with --allow-unverified',
        );
      }
      target = entry;
      io.stderr(
        `${entry.name}\n` +
          `File: ${entry.source.file} (${gib(entry.sizeBytes)})\n` +
          `Licence: ${entry.licence}, ${entry.licenceUrl}\n`,
      );
    }

    const result = await pullModel(target, {
      dir: values.dir ?? join(deps.home, '.memfit', 'models'),
      client: deps.createClient(values.offline === true),
      ...(deps.baseUrl === undefined ? {} : { baseUrl: deps.baseUrl }),
      guard: deps.guard ?? ((bytes, dir) => checkFreeSpace(bytes, dir)),
      onProgress: progressPrinter(io),
    });
    if (unverified) {
      io.stderr(
        `sha256: ${result.sha256} (${result.verified ? 'matches --sha256' : 'not checked: no --sha256 was given'})\n`,
      );
    }
    io.stdout(`${result.path}\n`);
    return EXIT.ok;
  } catch (error) {
    if (
      error instanceof PullUsageError ||
      error instanceof NetRefusedError ||
      error instanceof FreeSpaceError
    ) {
      io.stderr(`memfit pull: ${error.message}\n`);
      return EXIT.usage;
    }
    if (error instanceof PullError) {
      const hint = error.code === 'interrupted' ? '; run the same command again to resume' : '';
      io.stderr(`memfit pull: ${error.message}${hint}\n`);
      const refusal = error.code === 'unsafe-path' || error.code === 'busy';
      return refusal ? EXIT.usage : EXIT.failure;
    }
    if (error instanceof CatalogueError) {
      io.stderr(`memfit pull: ${error.message}\n`);
      return EXIT.failure;
    }
    throw error;
  }
}

export const pullCommand: Command = {
  name: 'pull',
  summary: 'Download and verify a model from the catalogue',
  run(args, io) {
    const catalogueFile = findCatalogue();
    return runPull(args, io, {
      home: homedir(),
      createClient: (offline) => createNetClient({ offline }),
      ...(catalogueFile === undefined ? {} : { catalogueFile }),
    });
  },
};
