import { join, resolve } from 'node:path';
import type { GgufSummary } from '@memfit/contracts';
import { ImportError } from './errors.ts';

export const IMPORT_SOURCES = ['ollama', 'lmstudio', 'hf'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** What the location of another tool's models depends on. */
export type SourceOptions = {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

/**
 * How one tool lays out its models. A path is given as its segments below the root. Only
 * what the tool documents is used; whether a file is a model is decided by its content.
 */
export type SourceLayout = {
  readonly root: (options: SourceOptions) => string;
  /** False for a directory that is not searched. */
  readonly enters: (path: readonly string[]) => boolean;
  /** False for a file that is not looked at. */
  readonly accepts: (path: readonly string[]) => boolean;
  readonly name: (path: readonly string[], summary: GgufSummary | null) => string;
};

const OLLAMA_BLOB = /^sha256-([0-9a-f]{12})[0-9a-f]{52}$/;

/**
 * https://docs.ollama.com/faq (the directory and `OLLAMA_MODELS`) and
 * https://docs.ollama.com/modelfile (`blobs/sha256-<digest>`). The manifests are not
 * documented, so they are not read: a model is named from its own GGUF metadata.
 */
const ollama: SourceLayout = {
  root: ({ home, env }) => env['OLLAMA_MODELS'] || join(home, '.ollama', 'models'),
  enters: (path) => path.length === 1 && path[0] === 'blobs',
  accepts: (path) => path.length === 2 && OLLAMA_BLOB.test(path[1] ?? ''),
  name: (path, summary) => {
    const digest = OLLAMA_BLOB.exec(path[1] ?? '')?.[1] ?? '';
    const label = [summary?.name, summary?.quantisation].filter(Boolean).join(' ');
    return label === '' ? `sha256-${digest}` : `${label} (${digest})`;
  },
};

/** https://lmstudio.ai/docs/app/advanced/import-model: `<publisher>/<model>/<file>.gguf`. */
const lmstudio: SourceLayout = {
  root: ({ home }) => join(home, '.lmstudio', 'models'),
  enters: () => true,
  accepts: () => true,
  name: (path) => path.join('/'),
};

/** Characters of a revision in a name: enough to tell two snapshots apart. */
const REVISION_SHOWN = 12;

/**
 * https://huggingface.co/docs/huggingface_hub/guides/manage-cache:
 * `models--<namespace>--<name>/snapshots/<revision>/<file>`, links to files in `blobs/`,
 * which is not searched because its file names are hashes. The name carries the start of
 * the revision: a cache can hold the same file of two revisions.
 */
const hf: SourceLayout = {
  root: ({ home, env }) =>
    env['HF_HUB_CACHE'] ||
    (env['HF_HOME'] ? join(env['HF_HOME'], 'hub') : join(home, '.cache', 'huggingface', 'hub')),
  enters: ([repo = '', kind]) =>
    repo.startsWith('models--') && (kind === undefined || kind === 'snapshots'),
  accepts: (path) => path.length >= 4,
  name: ([repo = '', , revision = '', ...file]) =>
    [
      `${repo.slice('models--'.length).replace('--', '/')}@${revision.slice(0, REVISION_SHOWN)}`,
      ...file,
    ].join('/'),
};

const LAYOUTS: Readonly<Record<ImportSource, SourceLayout>> = { ollama, lmstudio, hf };

/** The layout of a source; callers may pass a value that never went through a check. */
export function sourceLayout(source: ImportSource): SourceLayout {
  if (!IMPORT_SOURCES.includes(source)) {
    throw new ImportError(
      'unknown-source',
      `${JSON.stringify(source)} is not a source; use one of ${IMPORT_SOURCES.join(', ')}`,
    );
  }
  return LAYOUTS[source];
}

/** Where a tool keeps its models: its environment variable, else its default below `home`. */
export function sourceRoot(source: ImportSource, options: SourceOptions): string {
  return resolve(sourceLayout(source).root(options));
}
