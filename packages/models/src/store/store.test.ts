import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  StoreError,
  collectGarbage,
  listModels,
  removeModel,
  type GarbageOptions,
} from './index.ts';
import { tinyGguf } from './test/gguf.ts';

const GGUF = tinyGguf();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Above the largest pid of macOS and Linux, so no process has it. */
const DEAD_PID = 2 ** 30;
const UUID = '01234567-89ab-cdef-0123-456789abcdef';

describe('model store', { timeout: 60_000 }, () => {
  let base: string;
  let dir: string;
  let outside: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'memfit-store-'));
    dir = join(base, 'models');
    outside = join(base, 'outside');
    await mkdir(join(dir, '.partial'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(outside, 'real.gguf'), GGUF);
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  async function model(id: string, file: string, body: Uint8Array = GGUF): Promise<string> {
    await mkdir(join(dir, id), { recursive: true });
    await writeFile(join(dir, id, file), body);
    return join(dir, id, file);
  }

  async function link(id: string, file: string, target: string): Promise<string> {
    await mkdir(join(dir, id), { recursive: true });
    await symlink(target, join(dir, id, file));
    return join(dir, id, file);
  }

  /** A file in `.partial` that was last changed `age` milliseconds ago. */
  async function partial(name: string, age: number, body = 'half'): Promise<string> {
    const path = join(dir, '.partial', name);
    await writeFile(path, body);
    const when = new Date(Date.now() - age);
    await utimes(path, when, when);
    return path;
  }

  async function code(run: Promise<unknown>): Promise<string> {
    const error = await run.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(StoreError);
    return (error as StoreError).code;
  }

  /** Every path below the base directory. */
  const tree = async () => (await readdir(base, { recursive: true })).sort();

  describe('listModels', () => {
    it('describes downloaded, unverified, imported and broken models', async () => {
      await model('tiny-q4', 'tiny.gguf');
      await model('unverified-x', 'x.gguf', Buffer.from('not a model'));
      await link('hf-real', 'real.gguf', join(outside, 'real.gguf'));
      await link('hf-gone', 'gone.gguf', join(outside, 'gone.gguf'));
      const models = await listModels(dir);
      expect(models).toMatchObject([
        {
          id: 'hf-gone',
          origin: 'imported',
          target: join(outside, 'gone.gguf'),
          broken: true,
          bytes: 0,
          summary: null,
        },
        {
          id: 'hf-real',
          file: 'real.gguf',
          path: join(dir, 'hf-real', 'real.gguf'),
          origin: 'imported',
          target: join(outside, 'real.gguf'),
          broken: false,
          bytes: GGUF.length,
          summary: { name: 'Tiny', quantisation: 'Q4_K_M' },
        },
        {
          id: 'tiny-q4',
          origin: 'catalogue',
          target: null,
          broken: false,
          bytes: GGUF.length,
          summary: { architecture: 'llama' },
        },
        { id: 'unverified-x', origin: 'unverified', broken: false, bytes: 11, summary: null },
      ]);
    });

    it('ignores partials, stray files and directories that are links', async () => {
      await partial('tiny-q4--tiny.gguf.part', 0);
      await writeFile(join(dir, 'stray.gguf'), GGUF);
      await model('tiny-q4', 'notes.txt');
      await mkdir(join(dir, 'Not An Id'));
      await writeFile(join(dir, 'Not An Id', 'x.gguf'), GGUF);
      await symlink(outside, join(dir, 'linked'));
      expect(await listModels(dir)).toEqual([]);
    });

    it('has no models when the directory is missing', async () => {
      expect(await listModels(join(base, 'none'))).toEqual([]);
    });

    it('reports a directory it cannot read', async () => {
      expect(await code(listModels(join(outside, 'real.gguf')))).toBe('io');
    });
  });

  describe('removeModel', () => {
    it('removes a downloaded model and reports the freed bytes', async () => {
      const path = await model('tiny-q4', 'tiny.gguf');
      await model('tiny-q8', 'tiny.gguf');
      expect(await removeModel(dir, 'tiny-q4')).toEqual({
        id: 'tiny-q4',
        removed: [path],
        freedBytes: GGUF.length,
      });
      expect(existsSync(join(dir, 'tiny-q4'))).toBe(false);
      expect(existsSync(join(dir, 'tiny-q8', 'tiny.gguf'))).toBe(true);
    });

    it('removes only the link of an imported model', async () => {
      const path = await link('hf-real', 'real.gguf', join(outside, 'real.gguf'));
      expect(await removeModel(dir, 'hf-real')).toEqual({
        id: 'hf-real',
        removed: [path],
        freedBytes: 0,
      });
      expect(existsSync(join(dir, 'hf-real'))).toBe(false);
      expect(await readFile(join(outside, 'real.gguf'))).toEqual(GGUF);
    });

    it('does not follow a link to a directory inside a model', async () => {
      await link('odd', 'folder', outside);
      await removeModel(dir, 'odd');
      expect(await readdir(outside)).toEqual(['real.gguf']);
    });

    it('refuses a model directory that is a link', async () => {
      await symlink(outside, join(dir, 'linked'));
      const before = await tree();
      expect(await code(removeModel(dir, 'linked'))).toBe('unsafe-path');
      expect(await tree()).toEqual(before);
    });

    it('refuses a nested directory before it removes anything', async () => {
      await model('nested', 'a.gguf');
      await mkdir(join(dir, 'nested', 'z'));
      const before = await tree();
      expect(await code(removeModel(dir, 'nested'))).toBe('unsafe-path');
      expect(await tree()).toEqual(before);
    });

    it.each(['..', '.', '', '.partial', '../outside', 'a/b', '/', 'TINY'])(
      'refuses the id %j',
      async (id) => {
        const before = await tree();
        expect(await code(removeModel(dir, id))).toBe('unsafe-path');
        expect(await tree()).toEqual(before);
      },
    );

    it('knows only ids that are in the store, spelled as they are', async () => {
      expect(await code(removeModel(dir, 'nothing'))).toBe('not-found');
      expect(await code(removeModel(join(base, 'none'), 'nothing'))).toBe('not-found');
      await mkdir(join(dir, 'Upper'));
      expect(await code(removeModel(dir, 'upper'))).toBe('not-found');
    });

    it('refuses while a pull of the model runs, and not after it died', async () => {
      await model('tiny-q4', 'old.gguf');
      const lock = 'tiny-q4--tiny.gguf.part.lock';
      await partial(lock, 0, `${process.pid}\n`);
      expect(await code(removeModel(dir, 'tiny-q4'))).toBe('busy');
      expect(existsSync(join(dir, 'tiny-q4', 'old.gguf'))).toBe(true);
      await partial(lock, 0, `${DEAD_PID}\n`);
      await removeModel(dir, 'tiny-q4');
      expect(existsSync(join(dir, 'tiny-q4'))).toBe(false);
    });
  });

  describe('collectGarbage', () => {
    /** What is collected, by path below `dir`. A dry run must say the same and change nothing. */
    async function collect(options: GarbageOptions = {}): Promise<Record<string, string>> {
      const before = await tree();
      const planned = await collectGarbage(dir, { ...options, dryRun: true });
      expect(await tree()).toEqual(before);
      const removed = await collectGarbage(dir, options);
      expect(removed).toEqual(planned);
      for (const { path } of removed) expect(existsSync(path)).toBe(false);
      expect(await tree()).toHaveLength(before.length - removed.length);
      return Object.fromEntries(
        removed.map(({ path, kind }) => [path.slice(dir.length + 1), kind]),
      );
    }

    it('removes broken links and the directories they leave empty', async () => {
      await link('hf-gone', 'gone.gguf', join(outside, 'gone.gguf'));
      await model('mixed', 'kept.gguf');
      await link('mixed', 'gone.gguf', join(outside, 'gone.gguf'));
      await link('hf-real', 'real.gguf', join(outside, 'real.gguf'));
      await mkdir(join(dir, 'empty'));
      expect(await collect()).toEqual({
        'hf-gone/gone.gguf': 'broken-link',
        'hf-gone': 'empty-model-dir',
        'mixed/gone.gguf': 'broken-link',
        empty: 'empty-model-dir',
      });
      expect(await readFile(join(dir, 'mixed', 'kept.gguf'))).toEqual(GGUF);
      expect(await readFile(join(dir, 'hf-real', 'real.gguf'))).toEqual(GGUF);
    });

    it('keeps a link into a volume that is not mounted', async () => {
      const volumesDir = join(base, 'Volumes');
      await mkdir(join(volumesDir, 'mounted'), { recursive: true });
      // The disk `away` is not there: its file is not known to be gone.
      await link('hf-away', 'away.gguf', join(volumesDir, 'away', 'models', 'away.gguf'));
      // The disk `mounted` is there and the file is not: that link is broken.
      await link('hf-lost', 'lost.gguf', join(volumesDir, 'mounted', 'lost.gguf'));
      expect(await collect({ volumesDir })).toEqual({
        'hf-lost/lost.gguf': 'broken-link',
        'hf-lost': 'empty-model-dir',
      });
      expect(await readdir(join(dir, 'hf-away'))).toEqual(['away.gguf']);
      // Without the volumes directory in the way the same link is plain broken.
      expect(await collect({ volumesDir: join(base, 'elsewhere') })).toEqual({
        'hf-away/away.gguf': 'broken-link',
        'hf-away': 'empty-model-dir',
      });
    });

    it('removes an old partial with its sidecar and keeps a fresh one', async () => {
      await partial('old--a.gguf.part', 8 * DAY);
      await partial('old--a.gguf.part.json', 0);
      await partial('new--a.gguf.part', 6 * DAY);
      await partial('new--a.gguf.part.json', 6 * DAY);
      expect(await collect()).toEqual({
        '.partial/old--a.gguf.part': 'stale-partial',
        '.partial/old--a.gguf.part.json': 'stale-partial',
      });
      expect(await collect({ maxPartialAgeMs: DAY })).toEqual({
        '.partial/new--a.gguf.part': 'stale-partial',
        '.partial/new--a.gguf.part.json': 'stale-partial',
      });
    });

    it('takes the time from the caller', async () => {
      await partial('new--a.gguf.part', 0);
      expect(await collect()).toEqual({});
      expect(await collect({ now: Date.now() + 8 * DAY })).toEqual({
        '.partial/new--a.gguf.part': 'stale-partial',
      });
    });

    it('keeps everything a running pull holds', async () => {
      await partial('busy--a.gguf.part', 30 * DAY);
      await partial('busy--a.gguf.part.json', 30 * DAY);
      await partial('busy--a.gguf.part.lock', 30 * DAY, `${process.pid}\n`);
      await mkdir(join(dir, 'busy'));
      expect(await collect()).toEqual({});
    });

    it('removes what a dead pull left behind once it is an hour old', async () => {
      await partial('a--a.gguf.part.json', 2 * HOUR);
      await partial('b--b.gguf.part.lock', 2 * HOUR, `${DEAD_PID}\n`);
      await partial(`c--c.gguf.part.lock.${UUID}`, 2 * HOUR);
      await partial('d--d.gguf.part.json', 0);
      await partial('e--e.gguf.part.lock', 0, `${DEAD_PID}\n`);
      await partial(`f--f.gguf.part.lock.${UUID}`, 0);
      expect(await collect()).toEqual({
        '.partial/a--a.gguf.part.json': 'orphan',
        '.partial/b--b.gguf.part.lock': 'orphan',
        [`.partial/c--c.gguf.part.lock.${UUID}`]: 'orphan',
      });
    });

    it('never touches model files, files it does not know or links in .partial', async () => {
      const old = new Date(Date.now() - 365 * DAY);
      await utimes(await model('tiny-q4', 'tiny.gguf'), old, old);
      await utimes(await model('unverified-x', 'x.gguf', Buffer.from('junk')), old, old);
      await model('notes', 'readme.txt');
      await partial('something else', 365 * DAY);
      await utimes(join(outside, 'real.gguf'), old, old);
      await symlink(join(outside, 'real.gguf'), join(dir, '.partial', 'l--l.gguf.part'));
      expect(await collect()).toEqual({});
    });

    it('does not enter directories that are links', async () => {
      const elsewhere = join(base, 'elsewhere');
      await mkdir(elsewhere);
      await writeFile(join(elsewhere, 'a--a.gguf.part'), 'x');
      await symlink(join(base, 'missing'), join(elsewhere, 'gone.gguf'));
      await rm(join(dir, '.partial'), { recursive: true });
      await symlink(elsewhere, join(dir, '.partial'));
      await symlink(elsewhere, join(dir, 'linked'));
      expect(await collect({ now: Date.now() + 365 * DAY })).toEqual({});
    });

    it('finds nothing in a missing directory and does not create it', async () => {
      expect(await collectGarbage(join(base, 'none'))).toEqual([]);
      expect(existsSync(join(base, 'none'))).toBe(false);
    });
  });
});
