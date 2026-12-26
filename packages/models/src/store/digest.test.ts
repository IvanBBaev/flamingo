import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CatalogueEntry } from '@memfit/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importModel } from '../import/index.ts';
import {
  collectGarbage,
  listDownloads,
  listModels,
  modelInfo,
  partialDownloads,
  pullsInProgress,
  removeModel,
  verifyModels,
  type VerifiedModel,
} from './index.ts';
import { tinyGguf } from './test/gguf.ts';

const GGUF = tinyGguf();
const sha = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex');
const REVISION = 'a'.repeat(40);
/** Above the largest pid of macOS and Linux, so no process has it. */
const DEAD_PID = 2 ** 30;

const ENTRY: CatalogueEntry = {
  id: 'tiny-q4',
  name: 'Tiny (Q4)',
  source: { kind: 'huggingface', repo: 'owner/tiny', revision: REVISION, file: 'sub/tiny.gguf' },
  sha256: sha(GGUF),
  sizeBytes: GGUF.length,
  quantisation: 'Q4_K_M',
  licence: 'Apache-2.0',
  licenceUrl: 'https://example.org/LICENSE',
};
const catalogue = [ENTRY];

describe('digests of the store', { timeout: 60_000 }, () => {
  let base: string;
  let dir: string;
  let source: string;

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'memfit-digest-')));
    dir = join(base, 'models');
    source = join(base, 'tool', 'tiny.gguf');
    await put(source);
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  async function put(path: string, body: Uint8Array | string = GGUF): Promise<string> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    return path;
  }

  /** The body with one byte changed; its size stays. */
  async function flip(path: string): Promise<string> {
    const body = await readFile(path);
    body[body.length - 1] = (body.at(-1) ?? 0) ^ 1;
    await writeFile(path, body);
    return sha(body);
  }

  const add = () => importModel({ source: 'hf', name: 'tiny', path: source }, { dir });
  const statuses = (results: readonly VerifiedModel[]) =>
    results.map(({ id, status }) => `${id} ${status}`);
  const verify = async (id?: string) => statuses(await verifyModels(dir, { catalogue, id }));

  describe('verifyModels', () => {
    it('finds one changed byte in a downloaded model', async () => {
      const path = await put(join(dir, 'tiny-q4', 'tiny.gguf'));
      const expected = { sha256: ENTRY.sha256, source: 'catalogue' };
      const result = { id: 'tiny-q4', file: 'tiny.gguf', expected };
      expect(await verifyModels(dir, { catalogue })).toEqual([
        { ...result, status: 'ok', actual: ENTRY.sha256 },
      ]);
      const actual = await flip(path);
      expect(await verifyModels(dir, { catalogue })).toEqual([
        { ...result, status: 'changed', actual },
      ]);
    });

    it('compares an import with the digest it had when it was imported', async () => {
      const { id } = await add();
      expect(await verify()).toEqual([`${id} ok`]);
      await flip(source);
      expect(await verify()).toEqual([`${id} changed`]);
      // Importing it again does not accept the change; removing it first does.
      await add();
      expect(await verify()).toEqual([`${id} changed`]);
      await removeModel(dir, id);
      await add();
      expect(await verify()).toEqual([`${id} ok`]);
      await rm(source);
      expect(await verify()).toEqual([`${id} missing`]);
    });

    it('does not take a link for the catalogue model of the same name', async () => {
      await mkdir(join(dir, 'tiny-q4'), { recursive: true });
      await symlink(source, join(dir, 'tiny-q4', 'tiny.gguf'));
      expect(await verify()).toEqual(['tiny-q4 no-digest']);
    });

    it('has no digest for an unverified model and for an older import', async () => {
      await put(join(dir, 'unverified-x', 'x.gguf'));
      const { id, path } = await add();
      const record = `${path}.digest.json`;
      expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({ sha256: ENTRY.sha256 });
      for (const body of ['', '{}', '{"sha256":"abc"}']) {
        await writeFile(record, body);
        expect(await verify()).toEqual([`${id} no-digest`, 'unverified-x no-digest']);
      }
      await rm(record);
      expect(await verify()).toEqual([`${id} no-digest`, 'unverified-x no-digest']);
      // Importing it again records what was not recorded.
      await add();
      expect(await verify(id)).toEqual([`${id} ok`]);
    });

    it('does not read a record through a link', async () => {
      const { id, path } = await add();
      const elsewhere = await put(join(base, 'record'), `{"sha256":"${ENTRY.sha256}"}`);
      await rm(`${path}.digest.json`);
      await symlink(elsewhere, `${path}.digest.json`);
      expect(await verify()).toEqual([`${id} no-digest`]);
    });

    it('reports files that are gone from the store', async () => {
      const { id, path } = await add();
      await rm(path);
      await mkdir(join(dir, 'tiny-q4'));
      expect(await verify()).toEqual([`${id} missing`, 'tiny-q4 missing']);
      // A file of another name may come from an older catalogue.
      await put(join(dir, 'tiny-q4', 'older.gguf'));
      expect(await verify('tiny-q4')).toEqual(['tiny-q4 no-digest']);
    });

    it('gives each result as soon as it is known', async () => {
      await put(join(dir, 'tiny-q4', 'tiny.gguf'));
      await add();
      const seen: VerifiedModel[] = [];
      const onResult = (result: VerifiedModel) => void seen.push(result);
      expect(await verifyModels(dir, { catalogue, onResult })).toEqual(seen);
      expect(seen).toHaveLength(2);
    });

    it('refuses an unknown id and reads no models from a missing directory', async () => {
      expect(await verify()).toEqual([]);
      await mkdir(join(dir, 'empty'), { recursive: true });
      for (const [id, code] of [
        ['nope', 'not-found'],
        ['empty', 'not-found'],
        ['../tool', 'unsafe-path'],
      ] as const) {
        await expect(verifyModels(dir, { catalogue, id })).rejects.toMatchObject({ code });
        await expect(modelInfo(dir, id, { catalogue })).rejects.toMatchObject({ code });
      }
    });
  });

  it('describes a model with its digest and licence', async () => {
    await put(join(dir, 'tiny-q4', 'tiny.gguf'));
    const imported = await add();
    const [model] = (await listModels(dir)).filter(({ id }) => id === 'tiny-q4');
    expect(await modelInfo(dir, 'tiny-q4', { catalogue })).toEqual([
      {
        ...model,
        digest: { sha256: ENTRY.sha256, source: 'catalogue' },
        licence: { id: 'Apache-2.0', url: 'https://example.org/LICENSE' },
      },
    ]);
    expect(await modelInfo(dir, imported.id, { catalogue })).toEqual([
      { ...imported, digest: { sha256: ENTRY.sha256, source: 'recorded' }, licence: null },
    ]);
  });

  it('gc removes the record with its broken link, and reports the same in a dry run', async () => {
    const { id, path } = await add();
    expect(await collectGarbage(dir)).toEqual([]);
    await rm(source);
    const planned = await collectGarbage(dir, { dryRun: true });
    expect(planned.map(({ kind, path: at }) => [kind, at])).toEqual([
      ['broken-link', path],
      ['stale-digest', `${path}.digest.json`],
      ['empty-model-dir', join(dir, id)],
    ]);
    expect(existsSync(path)).toBe(false);
    expect(await readdir(join(dir, id))).toHaveLength(2);
    expect(await collectGarbage(dir)).toEqual(planned);
    expect(await readdir(dir)).toEqual([]);
  });

  it('gc keeps the record of a link into a volume that is not mounted', async () => {
    const { path } = await add();
    await rm(source);
    await rm(path);
    await symlink(join(base, 'volumes', 'disk', 'tiny.gguf'), path);
    expect(await collectGarbage(dir, { volumesDir: join(base, 'volumes') })).toEqual([]);
    expect(existsSync(`${path}.digest.json`)).toBe(true);
  });

  describe('listDownloads', () => {
    const partial = (name: string) => join(dir, '.partial', `${name}.part`);
    const sidecar = (file: string, sizeBytes: number | null) =>
      JSON.stringify({
        url: `https://example.org/o/r/resolve/${REVISION}/sub/${encodeURIComponent(file)}`,
        sha256: null,
        sizeBytes,
        etag: null,
      });

    it('tells running pulls from interrupted ones', async () => {
      await put(partial('a--b--c d.gguf'), 'half');
      await put(`${partial('a--b--c d.gguf')}.json`, sidecar('c d.gguf', 100));
      await put(`${partial('a--b--c d.gguf')}.lock`, `${process.pid}\n`);
      await put(partial('old--x.gguf'), 'ha');
      await put(`${partial('old--x.gguf')}.lock`, `${DEAD_PID}\n`);
      // Locked, but nothing is written yet; and a dead lock that is alone.
      await put(`${partial('new--n.gguf')}.lock`, `${process.pid}\n`);
      await put(`${partial('dead--n.gguf')}.lock`, `${DEAD_PID}\n`);
      const running = {
        id: 'a--b',
        file: 'c d.gguf',
        path: partial('a--b--c d.gguf'),
        bytes: 4,
        sizeBytes: 100,
        pid: process.pid,
      };
      const starting = {
        id: 'new',
        file: 'n.gguf',
        path: partial('new--n.gguf'),
        bytes: 0,
        sizeBytes: null,
        pid: process.pid,
      };
      expect(await listDownloads(dir)).toEqual([
        running,
        starting,
        {
          id: 'old',
          file: 'x.gguf',
          path: partial('old--x.gguf'),
          bytes: 2,
          sizeBytes: null,
          pid: null,
        },
      ]);
      expect(await pullsInProgress(dir)).toEqual([running, starting]);
    });

    it('gives no ages for a missing directory and does not create it', async () => {
      expect(await partialDownloads(dir)).toEqual([]);
      expect(existsSync(dir)).toBe(false);
    });

    it('gives the age of a running and of an abandoned download, and changes nothing', async () => {
      const now = Date.UTC(2026, 11, 26);
      const live = await put(partial('live--l.gguf'), 'half');
      await put(`${live}.lock`, `${process.pid}\n`);
      const abandoned = await put(partial('old--x.gguf'), 'ha');
      await put(`${abandoned}.json`, sidecar('x.gguf', 100));
      await put(`${abandoned}.lock`, `${DEAD_PID}\n`);
      await put(`${partial('new--n.gguf')}.lock`, `${process.pid}\n`);
      // The clock of the disk may be ahead: that is no negative age.
      await utimes(live, new Date(now + 5_000), new Date(now + 5_000));
      await utimes(abandoned, new Date(now - 90_000), new Date(now - 90_000));

      const snapshot = async () =>
        Promise.all(
          (await readdir(dir, { recursive: true })).sort().map(async (name) => {
            const path = join(dir, name);
            const { mtimeMs, ino, mode } = await lstat(path);
            const body = name.endsWith('.partial') ? null : await readFile(path, 'utf8');
            return { name, mtimeMs, ino, mode, body };
          }),
        );
      const before = await snapshot();
      expect(await partialDownloads(dir, { now })).toEqual([
        {
          id: 'live',
          file: 'l.gguf',
          path: live,
          bytes: 4,
          sizeBytes: null,
          pid: process.pid,
          ageMs: 0,
        },
        {
          id: 'new',
          file: 'n.gguf',
          path: partial('new--n.gguf'),
          bytes: 0,
          sizeBytes: null,
          pid: process.pid,
          ageMs: null,
        },
        {
          id: 'old',
          file: 'x.gguf',
          path: abandoned,
          bytes: 2,
          sizeBytes: 100,
          pid: null,
          ageMs: 90_000,
        },
      ]);
      expect(await snapshot()).toEqual(before);
    });

    it('finds none in a missing directory', async () => {
      expect(await listDownloads(dir)).toEqual([]);
      expect(existsSync(dir)).toBe(false);
    });
  });
});
