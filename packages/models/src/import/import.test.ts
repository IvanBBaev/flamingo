import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listModels, removeModel } from '../store/index.ts';
import { tinyGguf } from '../store/test/gguf.ts';
import {
  IMPORT_SOURCES,
  ImportError,
  findImportable,
  importModel,
  sourceRoot,
  type ImportLimits,
  type ImportSource,
} from './index.ts';

const DIGEST = '0123456789ab'.padEnd(64, 'c');
const OTHER_DIGEST = 'f'.repeat(64);
const REVISION = 'a'.repeat(40);

describe('import', { timeout: 60_000 }, () => {
  let home: string;
  let dir: string;

  beforeEach(async () => {
    // Real path: the temp directory of macOS is itself behind a link.
    home = await realpath(await mkdtemp(join(tmpdir(), 'memfit-import-')));
    dir = join(home, '.memfit', 'models');
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function put(path: string, body: Uint8Array | string = tinyGguf()): Promise<string> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    return path;
  }

  const find = (source: ImportSource, limits: Partial<ImportLimits> = {}) =>
    findImportable(source, { home, env: {}, limits: { minFileBytes: 0, ...limits } });
  const root = (source: ImportSource) => sourceRoot(source, { home, env: {} });

  /** Creates the directory of a tool with one model and returns the real file. */
  const FIXTURES: Record<ImportSource, () => Promise<string>> = {
    ollama: async () => {
      const blobs = join(root('ollama'), 'blobs');
      await put(join(blobs, `sha256-${OTHER_DIGEST}`), '{"not":"a model"}');
      await put(join(blobs, `sha256-${DIGEST}-partial`));
      await put(join(root('ollama'), 'manifests', 'library', 'tiny', 'latest'));
      return put(join(blobs, `sha256-${DIGEST}`));
    },
    lmstudio: () => put(join(root('lmstudio'), 'acme', 'tiny', 'tiny-q4.gguf')),
    hf: async () => {
      const repo = join(root('hf'), 'models--acme--tiny');
      const blob = await put(join(repo, 'blobs', DIGEST));
      await put(join(repo, 'refs', 'main'), REVISION);
      await mkdir(join(repo, 'snapshots', REVISION), { recursive: true });
      await symlink(
        join('..', '..', 'blobs', DIGEST),
        join(repo, 'snapshots', REVISION, 'tiny-q4.gguf'),
      );
      return blob;
    },
  };

  const EXPECTED = {
    ollama: {
      name: 'Tiny Q4_K_M (0123456789ab)',
      id: 'ollama-tiny-q4_k_m-0123456789ab',
      file: 'tiny-q4_k_m-0123456789ab.gguf',
    },
    lmstudio: {
      name: 'acme/tiny/tiny-q4.gguf',
      id: 'lmstudio-acme-tiny-tiny-q4',
      file: 'tiny-q4.gguf',
    },
    hf: {
      name: 'acme/tiny@aaaaaaaaaaaa/tiny-q4.gguf',
      id: 'hf-acme-tiny-aaaaaaaaaaaa-tiny-q4',
      file: 'tiny-q4.gguf',
    },
  } as const;

  /** Every entry of a directory with what must not change. */
  async function snapshot(path: string): Promise<unknown[]> {
    const names = (await readdir(path, { recursive: true })).sort();
    return Promise.all(
      names.map(async (name) => {
        const { ino, size, mtimeMs, nlink, mode } = await lstat(join(path, name));
        return { name, ino, size, mtimeMs, nlink, mode };
      }),
    );
  }

  async function code(run: Promise<unknown>): Promise<string> {
    const error = await run.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ImportError);
    return (error as ImportError).code;
  }

  describe('sourceRoot', () => {
    it('uses the default of each tool', () => {
      expect(IMPORT_SOURCES.map(root)).toEqual([
        join(home, '.ollama', 'models'),
        join(home, '.lmstudio', 'models'),
        join(home, '.cache', 'huggingface', 'hub'),
      ]);
    });

    it('honours the environment variables of the tools', () => {
      const at = (source: ImportSource, env: Record<string, string>) =>
        sourceRoot(source, { home, env });
      expect(at('ollama', { OLLAMA_MODELS: '/o' })).toBe('/o');
      expect(at('hf', { HF_HOME: '/h' })).toBe('/h/hub');
      expect(at('hf', { HF_HOME: '/h', HF_HUB_CACHE: '/c' })).toBe('/c');
      expect(at('ollama', { OLLAMA_MODELS: '' })).toBe(root('ollama'));
    });

    it('refuses an unknown source', async () => {
      const unknown = 'other' as ImportSource;
      expect(() => root(unknown)).toThrow(ImportError);
      expect(await code(find(unknown))).toBe('unknown-source');
    });
  });

  describe.each(IMPORT_SOURCES)('from %s', (source) => {
    it('lists each model once under a readable name', async () => {
      const real = await FIXTURES[source]();
      const found = await find(source);
      expect(found).toMatchObject([
        { source, name: EXPECTED[source].name, summary: { quantisation: 'Q4_K_M' } },
      ]);
      expect(await realpath(found[0]?.path ?? '')).toBe(real);
    });

    it('creates a link and leaves the source as it was', async () => {
      const real = await FIXTURES[source]();
      const before = await snapshot(root(source));
      const [candidate] = await find(source);
      if (candidate === undefined) throw new Error('the fixture was not found');

      const { id, file } = EXPECTED[source];
      const model = await importModel(candidate, { dir });
      const link = join(dir, id, file);
      expect(model).toMatchObject({ id, file, path: link, origin: 'imported', target: real });
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await readlink(link)).toBe(real);
      const stored = await readdir(dir, { recursive: true, withFileTypes: true });
      // The only file is the record of the digest: no model is copied.
      const files = stored.filter((entry) => entry.isFile()).map((entry) => entry.name);
      expect(files).toEqual([`${file}.digest.json`]);

      // The same again changes nothing and returns the same entry.
      expect(await importModel(candidate, { dir })).toEqual(model);
      expect(await listModels(dir)).toEqual([model]);
      await removeModel(dir, id);
      expect(await snapshot(root(source))).toEqual(before);
    });

    it('has no models when the directory is missing', async () => {
      expect(await find(source)).toEqual([]);
      expect(await readdir(home)).toEqual([]);
    });
  });

  describe('findImportable', () => {
    it('sorts by name and lists a file with two links once', async () => {
      const base = join(root('lmstudio'), 'acme', 'tiny');
      await put(join(base, 'b.gguf'));
      await symlink('b.gguf', join(base, 'c.gguf'));
      await put(join(base, 'a.gguf'));
      expect((await find('lmstudio')).map(({ name }) => name)).toEqual([
        'acme/tiny/a.gguf',
        'acme/tiny/b.gguf',
      ]);
    });

    it('does not follow links that leave the directory, are broken or are directories', async () => {
      const outside = await put(join(home, 'private', 'secret.gguf'));
      const base = join(root('lmstudio'), 'acme', 'tiny');
      await mkdir(base, { recursive: true });
      await symlink(outside, join(base, 'file.gguf'));
      await symlink(dirname(outside), join(base, 'folder'));
      await symlink(join(base, 'missing'), join(base, 'broken.gguf'));
      await symlink('loop.gguf', join(base, 'loop.gguf'));
      expect(await find('lmstudio')).toEqual([]);
    });

    it('works when the directory of the tool is itself a link', async () => {
      await put(join(home, 'disk', 'acme', 'tiny', 'tiny.gguf'));
      await mkdir(dirname(root('lmstudio')));
      await symlink(join(home, 'disk'), root('lmstudio'));
      expect(await find('lmstudio')).toHaveLength(1);
    });

    it('decides by content and keeps a GGUF file it cannot parse', async () => {
      const base = join(root('lmstudio'), 'acme', 'tiny');
      await put(join(base, 'fake.gguf'), 'something else');
      await put(join(base, 'short.gguf'), 'GG');
      await put(join(base, 'damaged.gguf'), 'GGUF and nothing more');
      expect(await find('lmstudio')).toMatchObject([
        { name: 'acme/tiny/damaged.gguf', bytes: 21, summary: null },
      ]);
    });

    it('names a blob without readable metadata by its digest', async () => {
      await put(join(root('ollama'), 'blobs', `sha256-${DIGEST}`), 'GGUF?');
      expect(await find('ollama')).toMatchObject([{ name: 'sha256-0123456789ab' }]);
    });

    it('keeps control characters of the metadata out of the name', async () => {
      const blob = join(root('ollama'), 'blobs', `sha256-${DIGEST}`);
      await put(blob, tinyGguf('Ti\u001b[2J\nny'));
      expect(await find('ollama')).toMatchObject([{ name: 'Ti [2J ny Q4_K_M (0123456789ab)' }]);
    });

    it('skips small files by default', async () => {
      await FIXTURES.lmstudio();
      expect(await findImportable('lmstudio', { home, env: {} })).toEqual([]);
    });

    it('stops at the depth limit and fails at the entry limit', async () => {
      await FIXTURES.lmstudio();
      expect(await find('lmstudio', { maxDepth: 1 })).toEqual([]);
      expect(await find('lmstudio', { maxDepth: 2, maxEntries: 3 })).toHaveLength(1);
      expect(await code(find('lmstudio', { maxEntries: 2 }))).toBe('too-many-entries');
    });
  });

  describe('importModel', () => {
    const candidate = (path: string, name = 'acme/tiny/tiny.gguf') =>
      ({ source: 'lmstudio', name, path }) as const;
    const ID = 'lmstudio-acme-tiny-tiny';

    it('tells two revisions of a file in the hf cache apart', async () => {
      const repo = join(root('hf'), 'models--acme--tiny');
      const other = 'b'.repeat(40);
      for (const [revision, digest] of [
        [REVISION, DIGEST],
        [other, OTHER_DIGEST],
      ] as const) {
        // Two files of different length, so they are not the same bytes.
        await put(join(repo, 'blobs', digest), Buffer.concat([tinyGguf(), Buffer.from(revision)]));
        await mkdir(join(repo, 'snapshots', revision), { recursive: true });
        await symlink(
          join('..', '..', 'blobs', digest),
          join(repo, 'snapshots', revision, 'tiny-q4.gguf'),
        );
      }
      const found = await find('hf');
      expect(found.map(({ name }) => name)).toEqual([
        'acme/tiny@aaaaaaaaaaaa/tiny-q4.gguf',
        'acme/tiny@bbbbbbbbbbbb/tiny-q4.gguf',
      ]);
      const ids = [];
      for (const one of found) ids.push((await importModel(one, { dir })).id);
      expect(ids).toEqual([
        'hf-acme-tiny-aaaaaaaaaaaa-tiny-q4',
        'hf-acme-tiny-bbbbbbbbbbbb-tiny-q4',
      ]);
    });

    it.each([
      ['a hidden file', '.tiny.gguf'],
      ['a control character', 'ti\nny.gguf'],
      ['another extension', 'tiny.bin'],
    ])('names the link itself when the source file name has %s', async (_what, name) => {
      const file = await put(join(home, 'elsewhere', name));
      const model = await importModel(candidate(file), { dir });
      expect(model).toMatchObject({ id: ID, file: `${ID.slice('lmstudio-'.length)}.gguf` });
      expect(await readlink(model.path)).toBe(file);
    });

    it('refuses a name that is taken and changes nothing', async () => {
      const first = await put(join(home, 'one', 'tiny.gguf'));
      const second = await put(join(home, 'two', 'tiny.gguf'));
      await importModel(candidate(first), { dir });
      expect(await code(importModel(candidate(second), { dir }))).toBe('exists');
      expect(await readlink(join(dir, ID, 'tiny.gguf'))).toBe(first);

      const file = await put(join(dir, 'lmstudio-regular', 'tiny.gguf'), 'mine');
      expect(await code(importModel(candidate(first, 'regular'), { dir }))).toBe('exists');
      expect(await readFile(file, 'utf8')).toBe('mine');
    });

    it('refuses a file that is already in the store', async () => {
      const path = await put(join(dir, 'tiny', 'tiny.gguf'));
      expect(await code(importModel(candidate(path), { dir }))).toBe('unsafe-path');
      expect(await readdir(dir)).toEqual(['tiny']);
    });

    it('refuses a model directory that is a link', async () => {
      const path = await put(join(home, 'one', 'tiny.gguf'));
      await mkdir(join(dir, 'target'), { recursive: true });
      await symlink(join(dir, 'target'), join(dir, ID));
      expect(await code(importModel(candidate(path), { dir }))).toBe('unsafe-path');
      expect(await readdir(join(dir, 'target'))).toEqual([]);
    });

    it('refuses what is gone, is a directory or has no usable name', async () => {
      expect(await code(importModel(candidate(join(home, 'gone.gguf')), { dir }))).toBe(
        'not-found',
      );
      expect(await code(importModel(candidate(home), { dir }))).toBe('not-found');
      const path = await put(join(home, 'one', 'tiny.gguf'));
      expect(await code(importModel(candidate(path, '///'), { dir }))).toBe('unsafe-path');
      expect(existsSync(dir)).toBe(false);
    });

    it('makes short, safe ids and a private directory', async () => {
      const path = await put(join(home, 'one', 'tiny.gguf'));
      const { id } = await importModel(candidate(path, `../Ä B//${'x'.repeat(300)}`), { dir });
      expect(id).toMatch(/^lmstudio-\.\.-b-x+$/);
      expect(id.length).toBeLessThanOrEqual('lmstudio-'.length + 120);
      expect((await lstat(dir)).mode & 0o777).toBe(0o700);
    });
  });
});
