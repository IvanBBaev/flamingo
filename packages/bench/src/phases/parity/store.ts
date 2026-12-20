import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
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

async function atomicSave(path: string, reference: ParityReference) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(reference, null, 2)}\n`, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
