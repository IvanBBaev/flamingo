import type { Dirent } from 'node:fs';
import { open, opendir, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { GgufSummary } from '@memfit/contracts';
import { summaryOrNull } from '../store/store.ts';
import { ImportError, inImport } from './errors.ts';
import { sourceLayout, sourceRoot, type ImportSource, type SourceOptions } from './sources.ts';

export type ImportLimits = {
  /** Levels of directories below the root that are searched; deeper ones are not. */
  readonly maxDepth: number;
  /** Directory entries in total; more is an error, because the list would be incomplete. */
  readonly maxEntries: number;
  /** Smaller files are not models; most are configuration files. */
  readonly minFileBytes: number;
};

export const IMPORT_LIMITS: ImportLimits = {
  maxDepth: 8,
  maxEntries: 50_000,
  minFileBytes: 1024 * 1024,
};

export type FindOptions = SourceOptions & { readonly limits?: Partial<ImportLimits> };

/** A GGUF file in the directory of another tool. */
export type ImportCandidate = {
  readonly source: ImportSource;
  /** Readable name, unique in most directories but not in all. */
  readonly name: string;
  /** Where the file was found; may be a link inside the other tool's directory. */
  readonly path: string;
  readonly bytes: number;
  /** `null` when the file starts like a GGUF file but cannot be read as one. */
  readonly summary: GgufSummary | null;
};

const MAGIC = 'GGUF';

function absent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code ?? '';
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code);
}

/** `run`, or `null` when the file is not there: a dangling link, or removed meanwhile. */
async function ifPresent<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    if (absent(error)) return null;
    throw error;
  }
}

async function startsLikeGguf(path: string): Promise<boolean> {
  const handle = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    return bytesRead === 4 && buffer.toString('latin1') === MAGIC;
  } finally {
    await handle.close();
  }
}

/** Metadata and file names come from strangers: no control characters in a name. */
function printable(name: string): string {
  return name.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
}

/**
 * The GGUF files another tool has, sorted by name, each real file once. A link counts when
 * its file is inside the tool's directory; linked directories are not searched. Nothing is
 * written there. A missing directory has no files; `sourceRoot` says which one was searched.
 */
export function findImportable(
  source: ImportSource,
  options: FindOptions,
): Promise<readonly ImportCandidate[]> {
  return inImport(`search the models of ${source}`, async () => {
    const layout = sourceLayout(source);
    const root = sourceRoot(source, options);
    const limits: ImportLimits = { ...IMPORT_LIMITS, ...options.limits };
    const realRoot = await ifPresent(() => realpath(root));
    if (realRoot === null) return [];
    const inside = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;

    const seen = new Set<string>();
    const candidates: ImportCandidate[] = [];
    let entryCount = 0;

    const look = async (segments: readonly string[]): Promise<void> => {
      const path = join(root, ...segments);
      const real = await ifPresent(() => realpath(path));
      if (real === null || !real.startsWith(inside) || seen.has(real)) return;
      const stats = await ifPresent(() => stat(real));
      if (stats === null || !stats.isFile() || stats.size < limits.minFileBytes) return;
      if (!(await ifPresent(() => startsLikeGguf(real)))) return;
      seen.add(real);
      const summary = await summaryOrNull(real);
      const name = printable(layout.name(segments, summary));
      candidates.push({ source, name, path, bytes: stats.size, summary });
    };

    const walk = async (segments: readonly string[]): Promise<void> => {
      const entries: Dirent[] = [];
      const directory = await ifPresent(() => opendir(join(root, ...segments)));
      if (directory === null) return;
      for await (const entry of directory) {
        entryCount += 1;
        if (entryCount > limits.maxEntries) {
          throw new ImportError(
            'too-many-entries',
            `${root} has more than ${limits.maxEntries} entries; memfit does not search it`,
          );
        }
        entries.push(entry);
      }
      // Sorted, so that the same one of two links to a file is listed every time.
      entries.sort((a, b) => (a.name < b.name ? -1 : 1));
      for (const entry of entries) {
        const below = [...segments, entry.name];
        if (entry.isDirectory()) {
          if (below.length <= limits.maxDepth && layout.enters(below)) await walk(below);
        } else if ((entry.isFile() || entry.isSymbolicLink()) && layout.accepts(below)) {
          await look(below);
        }
      }
    };

    await walk([]);
    const key = ({ name, path }: ImportCandidate): string => `${name}\0${path}`;
    return candidates.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  });
}
