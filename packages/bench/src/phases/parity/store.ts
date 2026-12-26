import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * Reference store: what a `reference`-state run with `--parity` produced, so later runs of
 * the same engine, model and context can be compared with it. One JSON file per key, outside
 * the repository by default (`~/.memfit/parity/`), so gate step 6 never sees it.
 */

export const PARITY_REFERENCE_SCHEMA_ID = 'memfit.parity-reference/0';

/** Default store directory under the user's home. */
export function defaultParityStoreDir(home: string = homedir()): string {
  return join(home, '.memfit', 'parity');
}

const alternativeSchema = z.strictObject({ token: z.string(), logprob: z.number() });
const outputSchema = z.strictObject({
  pieces: z.array(z.string()),
  logprobs: z
    .array(
      z.strictObject({
        token: z.string(),
        logprob: z.number(),
        top: z.array(alternativeSchema),
      }),
    )
    .nullable(),
});

export const parityReferenceSchema = z.strictObject({
  schema: z.literal(PARITY_REFERENCE_SCHEMA_ID),
  /** What must match for a run to use this reference. */
  key: z.strictObject({
    recipeId: z.string().min(1),
    modelSha256: z.string().min(1),
    ctx: z.int().positive(),
    promptSha256: z.string().min(1),
  }),
  /** Id of the sealed record of the reference run. */
  recordId: z.string().min(1),
  buildSha256: z.string().optional(),
  workload: z.string().min(1),
  engineVersion: z.string().min(1),
  /** Recorded argv of the reference engine (home shown as `~`, no port). */
  argv: z.array(z.string()),
  /** The two A/A passes of the reference were identical (tokens and logprobs). */
  deterministic: z.boolean(),
  aaBoundPct: z.number().min(0).max(100),
  /** The first A/A pass, one output per parity prompt. */
  outputs: z.array(outputSchema).min(1),
});
export type ParityReference = z.infer<typeof parityReferenceSchema>;
export type ParityReferenceKey = ParityReference['key'];

/** File name of a key: sha256 of its fields in a fixed order. */
export function referenceFileName(key: ParityReferenceKey): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([key.recipeId, key.modelSha256, key.ctx, key.promptSha256]))
    .digest('hex');
  return `${digest}.json`;
}

/** Loads the reference for `key`; `null` if there is none. Throws if the file is unreadable. */
export async function loadReference(
  dir: string,
  key: ParityReferenceKey,
): Promise<ParityReference | null> {
  let text: string;
  try {
    text = await readFile(join(dir, referenceFileName(key)), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const reference = parityReferenceSchema.parse(JSON.parse(text));
  if (
    reference.key.recipeId !== key.recipeId ||
    reference.key.modelSha256 !== key.modelSha256 ||
    reference.key.ctx !== key.ctx ||
    reference.key.promptSha256 !== key.promptSha256
  ) {
    throw new Error('parity reference does not match its key');
  }
  return reference;
}

/** Saves `reference` under its key (write to a temporary file, then rename). */
export async function saveReference(dir: string, reference: ParityReference): Promise<string> {
  const checked = parityReferenceSchema.parse(reference);
  await mkdir(dir, { recursive: true });
  const path = join(dir, referenceFileName(checked.key));
  // Archive the previous active reference before replacing it. Never use an
  // untrusted record ID directly in a path.
  const previous = await loadReference(dir, checked.key);
  if (previous && previous.recordId !== checked.recordId) {
    const history = join(dir, 'history', referenceFileName(checked.key).slice(0, -5));
    await mkdir(history, { recursive: true });
    const digest = createHash('sha256').update(JSON.stringify(previous)).digest('hex');
    await atomicSave(join(history, digest + '.json'), previous);
  }
  await atomicSave(path, checked);
  return path;
}

/** One stored reference; `reference` is `null` when its file cannot be read as one. */
export type StoredReference = {
  /** The digest of the key, which is also the name of the file. */
  readonly id: string;
  readonly reference: ParityReference | null;
};

const REFERENCE_FILE = /^([0-9a-f]{64})\.json$/;

/** The active references of the store, sorted by id; none when there is no store. */
export async function listReferences(dir: string): Promise<StoredReference[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const stored: StoredReference[] = [];
  for (const entry of entries) {
    const id = entry.isFile() ? REFERENCE_FILE.exec(entry.name)?.[1] : undefined;
    if (id === undefined) continue;
    const text = await readFile(join(dir, entry.name), 'utf8');
    stored.push({ id, reference: parseReference(text, entry.name) });
  }
  return stored.sort((a, b) => (a.id < b.id ? -1 : 1));
}

function parseReference(text: string, name: string): ParityReference | null {
  try {
    const reference = parityReferenceSchema.parse(JSON.parse(text));
    return referenceFileName(reference.key) === name ? reference : null;
  } catch {
    return null;
  }
}

/** The shortest beginning of an id that `forgetReference` takes. */
export const REFERENCE_ID_MIN = 12;

/**
 * Removes the active reference `id` names, in full or by at least its first 12 characters, and
 * returns it. Only a file that `listReferences` found is ever removed, so `id` never reaches a
 * path. Throws when no reference, or more than one, matches. The archive of replaced
 * references stays.
 */
export async function forgetReference(dir: string, id: string): Promise<StoredReference> {
  const matches =
    id.length < REFERENCE_ID_MIN
      ? []
      : (await listReferences(dir)).filter((stored) => stored.id.startsWith(id));
  const [match] = matches;
  if (match === undefined) throw new Error(`no stored parity reference has the id "${id}"`);
  if (matches.length > 1) throw new Error(`more than one parity reference starts with "${id}"`);
  await rm(join(dir, `${match.id}.json`));
  return match;
}

async function atomicSave(path: string, reference: ParityReference) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(reference, null, 2)}\n`, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
