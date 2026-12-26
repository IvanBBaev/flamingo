import { constants } from 'node:fs';
import { open, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { catalogueEntrySchema, type CatalogueEntry } from '@memfit/contracts';
import { z } from 'zod';
import { createFile, hashFile } from '../pull/files.ts';
import { entriesOf, fileBehind, isModelEntry, isModelId, modelIds } from './entries.ts';
import { StoreError, inStore } from './errors.ts';
import { describeModel, type StoredModel } from './store.ts';

/** `<file>.gguf.digest.json`, next to the model: not a `.gguf`, so no listing shows it. */
const RECORD_SUFFIX = '.digest.json';

const recordSchema = z.strictObject({ sha256: catalogueEntrySchema.shape.sha256 });

/** The model file a digest record belongs to, or `null` when `name` is not a record's. */
export function recordedFile(name: string): string | null {
  return name.endsWith(`.gguf${RECORD_SUFFIX}`) ? name.slice(0, -RECORD_SUFFIX.length) : null;
}

/** The digest recorded for a model file, or `null` when there is no record memfit wrote. */
export async function readDigest(modelPath: string): Promise<string | null> {
  let text: string;
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
    const handle = await open(`${modelPath}${RECORD_SUFFIX}`, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      if (!(await handle.stat()).isFile()) return null;
      text = await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  }
  try {
    return recordSchema.parse(JSON.parse(text)).sha256;
  } catch {
    return null;
  }
}

/** Records the digest of a model file, in place of an earlier record. */
export async function writeDigest(modelPath: string, sha256: string): Promise<void> {
  const path = `${modelPath}${RECORD_SUFFIX}`;
  await rm(path, { force: true });
  const handle = await createFile(path);
  try {
    await handle.writeFile(`${JSON.stringify({ sha256 })}\n`);
  } finally {
    await handle.close();
  }
}

/** The digest a model file must have, and who says so. */
export type ExpectedDigest = {
  readonly sha256: string;
  /** `recorded`: what the file had when it was imported. */
  readonly source: 'catalogue' | 'recorded';
};

export type ModelInfo = StoredModel & {
  /** `null` when neither the catalogue nor the store has one. */
  readonly digest: ExpectedDigest | null;
  /** From the catalogue; `null` for a model that is not in it. */
  readonly licence: { readonly id: string; readonly url: string } | null;
};

export type VerifyStatus =
  | 'ok'
  /** The file does not have the expected digest. */
  | 'changed'
  /** The model has an entry or a record in the store, but no file. */
  | 'missing'
  /** There is nothing to compare the file with; it was not read. */
  | 'no-digest';

export type VerifiedModel = {
  readonly id: string;
  readonly file: string;
  readonly status: VerifyStatus;
  readonly expected: ExpectedDigest | null;
  /** The digest the file has now; `null` when it was not read. */
  readonly actual: string | null;
};

type Catalogue = readonly CatalogueEntry[];

const fileName = (entry: CatalogueEntry): string => entry.source.file.split('/').at(-1) ?? '';

/** The catalogue entry a downloaded file comes from. A link is never one: `pull` makes none. */
function catalogued(catalogue: Catalogue, model: StoredModel): CatalogueEntry | null {
  if (model.target !== null) return null;
  return catalogue.find((entry) => entry.id === model.id && fileName(entry) === model.file) ?? null;
}

async function expectedDigest(
  model: StoredModel,
  entry: CatalogueEntry | null,
): Promise<ExpectedDigest | null> {
  if (entry !== null) return { sha256: entry.sha256, source: 'catalogue' };
  const sha256 = await readDigest(model.path);
  return sha256 === null ? null : { sha256, source: 'recorded' };
}

/** Refuses an id that is not one, and one that has no directory in the store. */
async function checkKnown(root: string, id: string): Promise<void> {
  if (!isModelId(id)) {
    throw new StoreError('unsafe-path', `refused the model id ${JSON.stringify(id)}`);
  }
  if (!(await modelIds(root)).includes(id)) {
    throw new StoreError('not-found', `no model '${id}' in ${root}`);
  }
}

/**
 * Everything memfit knows about one model without hashing it: one item per `.gguf` file or
 * link in its directory, sorted by file name.
 */
export function modelInfo(
  dir: string,
  id: string,
  options: { readonly catalogue: Catalogue },
): Promise<readonly ModelInfo[]> {
  const root = resolve(dir);
  return inStore(`describe the model ${JSON.stringify(id)}`, async () => {
    await checkKnown(root, id);
    const infos: ModelInfo[] = [];
    for (const { name } of (await entriesOf(join(root, id))).filter(isModelEntry)) {
      const model = await describeModel(root, id, name);
      const entry = catalogued(options.catalogue, model);
      infos.push({
        ...model,
        digest: await expectedDigest(model, entry),
        licence: entry === null ? null : { id: entry.licence, url: entry.licenceUrl },
      });
    }
    if (infos.length === 0) throw new StoreError('not-found', `no model '${id}' in ${root}`);
    return infos;
  });
}

async function verifyFile(
  root: string,
  id: string,
  file: string,
  catalogue: Catalogue,
): Promise<VerifiedModel> {
  const model = await describeModel(root, id, file);
  const expected = await expectedDigest(model, catalogued(catalogue, model));
  if ((await fileBehind(model.path)) === 'gone') {
    return { id, file, status: 'missing', expected, actual: null };
  }
  if (expected === null) return { id, file, status: 'no-digest', expected, actual: null };
  // `hashFile` follows no link, so it gets the file an import leads to.
  const actual = await hashFile(model.target === null ? model.path : await realpath(model.path));
  return { id, file, status: actual === expected.sha256 ? 'ok' : 'changed', expected, actual };
}

/** The files of one model that should be there and have no entry. */
async function lostFiles(
  root: string,
  id: string,
  catalogue: Catalogue,
): Promise<readonly VerifiedModel[]> {
  const names = (await entriesOf(join(root, id))).map((entry) => entry.name);
  const lost: VerifiedModel[] = [];
  for (const name of names) {
    const file = recordedFile(name);
    if (file === null || names.includes(file)) continue;
    const sha256 = await readDigest(join(root, id, file));
    if (sha256 === null) continue;
    const expected: ExpectedDigest = { sha256, source: 'recorded' };
    lost.push({ id, file, status: 'missing', expected, actual: null });
  }
  // Only for a directory without any model: a newer catalogue may name another file.
  const entry = catalogue.find((candidate) => candidate.id === id);
  if (entry !== undefined && lost.length === 0 && !names.some((name) => name.endsWith('.gguf'))) {
    const expected: ExpectedDigest = { sha256: entry.sha256, source: 'catalogue' };
    lost.push({ id, file: fileName(entry), status: 'missing', expected, actual: null });
  }
  return lost;
}

/**
 * Hashes the files of the store, or of one model, and compares each with the digest of the
 * catalogue or, for an import, with the one recorded when it was imported. A model without
 * either is reported and not read. `onResult` gets each result as soon as it is known.
 */
export function verifyModels(
  dir: string,
  options: {
    readonly catalogue: Catalogue;
    /** Default: every model. */
    readonly id?: string | undefined;
    readonly onResult?: (result: VerifiedModel) => void;
  },
): Promise<readonly VerifiedModel[]> {
  const { catalogue, id: only, onResult } = options;
  const root = resolve(dir);
  return inStore(`verify the models in ${root}`, async () => {
    if (only !== undefined) await checkKnown(root, only);
    const results: VerifiedModel[] = [];
    const add = (result: VerifiedModel): void => {
      results.push(result);
      onResult?.(result);
    };
    for (const id of only === undefined ? await modelIds(root) : [only]) {
      for (const { name } of (await entriesOf(join(root, id))).filter(isModelEntry)) {
        add(await verifyFile(root, id, name, catalogue));
      }
      for (const lost of await lostFiles(root, id, catalogue)) add(lost);
    }
    if (only !== undefined && results.length === 0) {
      throw new StoreError('not-found', `no model '${only}' in ${root}`);
    }
    return results;
  });
}
