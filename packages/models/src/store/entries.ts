import type { Dirent, Stats } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { catalogueEntrySchema } from '@memfit/contracts';

export function isModelId(id: string): boolean {
  return catalogueEntrySchema.shape.id.safeParse(id).success;
}

/** True for a directory; false for a symlink to one, for anything else and for nothing. */
export async function isRealDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** The entries of a directory, sorted by name; none when it does not exist. */
export async function entriesOf(dir: string): Promise<Dirent[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The names of the model directories in `root`. A symlink to a directory is not one. */
export async function modelIds(root: string): Promise<string[]> {
  return (await entriesOf(root))
    .filter((entry) => entry.isDirectory() && isModelId(entry.name))
    .map((entry) => entry.name);
}

/** True for what `listModels` shows: a `.gguf` file or link. */
export function isModelEntry(entry: Dirent): boolean {
  return entry.name.endsWith('.gguf') && (entry.isFile() || entry.isSymbolicLink());
}

/**
 * The regular file a path leads to; `gone` when there is none; `unknown` when the system
 * would not say, for example without permission.
 */
export async function fileBehind(path: string): Promise<Stats | 'gone' | 'unknown'> {
  try {
    const stats = await stat(path);
    return stats.isFile() ? stats : 'gone';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code) ? 'gone' : 'unknown';
  }
}
