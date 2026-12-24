import { lstat, readlink, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { GgufSummary } from '@memfit/contracts';
import { GgufError, readGgufSummary } from '@memfit/gguf-meta';
import {
  entriesOf,
  fileBehind,
  isModelEntry,
  isModelId,
  isRealDirectory,
  modelIds,
} from './entries.ts';
import { StoreError, inStore } from './errors.ts';
import { pullerOf } from './partials.ts';

/** `imported` is a link to a file another tool owns. */
export type ModelOrigin = 'catalogue' | 'unverified' | 'imported';

export type StoredModel = {
  readonly id: string;
  /** File name inside the model's directory. */
  readonly file: string;
  /** Path inside the store; for an imported model this is the link. */
  readonly path: string;
  /** Size of the real file; 0 when the link is broken. */
  readonly bytes: number;
  readonly origin: ModelOrigin;
  /** Where the link points; `null` for a regular file. */
  readonly target: string | null;
  /** True for a link that does not lead to a readable regular file. */
  readonly broken: boolean;
  /** `null` when the file cannot be read as GGUF. */
  readonly summary: GgufSummary | null;
};

export type RemovedModel = {
  readonly id: string;
  /** Paths of the entries that were removed. */
  readonly removed: readonly string[];
  /** Size of the regular files; the target of a link is not touched and not counted. */
  readonly freedBytes: number;
};

/** The summary of a GGUF file, or `null` when it cannot be read as one. */
export async function summaryOrNull(path: string): Promise<GgufSummary | null> {
  try {
    return await readGgufSummary(path);
  } catch (error) {
    if (error instanceof GgufError) return null;
    throw error;
  }
}

/** Describes `<root>/<id>/<file>`, which must exist. */
export async function describeModel(root: string, id: string, file: string): Promise<StoredModel> {
  const path = join(root, id, file);
  const linked = (await lstat(path)).isSymbolicLink();
  const target = linked ? resolve(dirname(path), await readlink(path)) : null;
  const real = await fileBehind(path);
  const found = typeof real === 'string' ? null : real;
  return {
    id,
    file,
    path,
    bytes: found?.size ?? 0,
    origin: linked ? 'imported' : id.startsWith('unverified-') ? 'unverified' : 'catalogue',
    target,
    broken: linked && found === null,
    summary: found === null ? null : await summaryOrNull(path),
  };
}

/**
 * The models in `dir`, sorted by id and file name: every `.gguf` file or link in a directory
 * that has a model id as its name. Everything else is skipped; a missing `dir` holds none.
 */
export function listModels(dir: string): Promise<readonly StoredModel[]> {
  const root = resolve(dir);
  return inStore(`list the models in ${root}`, async () => {
    const models: StoredModel[] = [];
    for (const id of await modelIds(root)) {
      for (const entry of await entriesOf(join(root, id))) {
        if (isModelEntry(entry)) models.push(await describeModel(root, id, entry.name));
      }
    }
    return models;
  });
}

/**
 * Removes the directory of one model. Links are removed, never followed, so the file of an
 * imported model stays where it is. Refuses, before it removes anything, a directory that is
 * itself a link or holds another directory, and a model that is being pulled.
 */
export function removeModel(dir: string, id: string): Promise<RemovedModel> {
  const root = resolve(dir);
  return inStore(`remove the model ${JSON.stringify(id)}`, async () => {
    if (!isModelId(id)) {
      throw new StoreError('unsafe-path', `refused the model id ${JSON.stringify(id)}`);
    }
    const owner = await pullerOf(root, id);
    if (owner !== null) {
      throw new StoreError('busy', `process ${owner} is pulling the model '${id}'`);
    }
    // By listed name: a case-insensitive file system would also open a directory `ID`.
    if (!(await entriesOf(root)).some((entry) => entry.name === id)) {
      throw new StoreError('not-found', `no model '${id}' in ${root}`);
    }
    const modelDir = join(root, id);
    if (!(await isRealDirectory(modelDir))) {
      throw new StoreError('unsafe-path', `refused ${modelDir}: it is not a real directory`);
    }
    const entries = await entriesOf(modelDir);
    const nested = entries.find((entry) => entry.isDirectory());
    if (nested !== undefined) {
      throw new StoreError(
        'unsafe-path',
        `refused ${modelDir}: it holds the directory ${JSON.stringify(nested.name)}, which memfit did not create`,
      );
    }
    const removed: string[] = [];
    let freedBytes = 0;
    for (const entry of entries) {
      const path = join(modelDir, entry.name);
      const stats = await lstat(path);
      await unlink(path);
      removed.push(path);
      if (stats.isFile()) freedBytes += stats.size;
    }
    await rmdir(modelDir);
    return { id, removed, freedBytes };
  });
}
