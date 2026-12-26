import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { formatReferences } from './format.ts';
import {
  PARITY_REFERENCE_SCHEMA_ID,
  forgetReference,
  listReferences,
  loadReference,
  referenceFileName,
  saveReference,
  type ParityReference,
} from './store.ts';

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'memfit-parity-store-'));
  dir = join(root, 'parity');
});
afterEach(() => rm(root, { recursive: true, force: true }));

const reference = (recipeId: string, recordId = 'r'.repeat(64)): ParityReference => ({
  schema: PARITY_REFERENCE_SCHEMA_ID,
  key: { recipeId, modelSha256: 'a'.repeat(64), ctx: 8192, promptSha256: 'b'.repeat(64) },
  recordId,
  workload: 'decode-8k',
  engineVersion: '1.0.0',
  argv: ['engine'],
  deterministic: true,
  aaBoundPct: 0,
  outputs: [{ pieces: ['x'], logprobs: null }],
});
const idOf = (r: ParityReference) => referenceFileName(r.key).slice(0, -5);

it('P0-55 AC4: lists the active references and forgets one by its id', async () => {
  expect(await listReferences(dir)).toEqual([]);
  expect(formatReferences([])).toBe('No stored parity references.\n');
  const [a, b] = [reference('a'), reference('b')];
  await saveReference(dir, reference('a', 'older'));
  await saveReference(dir, a);
  await saveReference(dir, b);
  const stored = await listReferences(dir);
  expect(stored.map((s) => s.id)).toEqual([idOf(a), idOf(b)].sort());
  expect(formatReferences(stored)).toContain(`| ${idOf(a).slice(0, 12)} | a | 1.0.0 |`);

  expect((await forgetReference(dir, idOf(a).slice(0, 12))).id).toBe(idOf(a));
  expect((await listReferences(dir)).map((s) => s.id)).toEqual([idOf(b)]);
  expect(await loadReference(dir, a.key)).toBeNull();
  expect(await readdir(join(dir, 'history', idOf(a)))).toHaveLength(1);
});

it('P0-55: removes only files of the store that the list shows', async () => {
  const kept = reference('kept');
  await saveReference(dir, kept);
  const outside = `${'c'.repeat(64)}.json`;
  await writeFile(join(root, outside), '{}');
  await writeFile(join(dir, 'notes.json'), '{}');
  await mkdir(join(dir, `${'d'.repeat(64)}.json`));
  for (const id of [
    '',
    idOf(kept).slice(0, 11),
    `${idOf(kept)}.json`,
    `../${'c'.repeat(64)}`,
    join(root, 'c'.repeat(64)),
    `../parity/${idOf(kept)}`,
    'notes',
    'd'.repeat(64),
    'e'.repeat(64),
  ])
    await expect(forgetReference(dir, id)).rejects.toThrow('no stored parity reference');
  expect(await readdir(root)).toContain(outside);
  expect(await readdir(dir)).toHaveLength(3);
});

it('P0-55: lists a file it cannot read as a reference, so that it can be forgotten', async () => {
  await mkdir(dir);
  const id = 'f'.repeat(64);
  await writeFile(join(dir, `${id}.json`), JSON.stringify(reference('moved')));
  const stored = await listReferences(dir);
  expect(stored).toEqual([{ id, reference: null }]);
  expect(formatReferences(stored)).toContain('| ffffffffffff | unreadable |');
  await forgetReference(dir, id);
  expect(await listReferences(dir)).toEqual([]);
});
