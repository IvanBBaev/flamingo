import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NetHostError, NetOfflineError, createNetClient, memoryLog } from '@memfit/net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PullError, pullModel, type PullOptions, type PullTarget } from './index.ts';
import { sampleBytes, serve, sha256, startFixture, type Fixture } from './test/fixture.ts';

const BODY = sampleBytes(200_000);
const CUT = 70_000;
const REVISION = 'a'.repeat(40);
const TARGET = {
  id: 'tiny-q4',
  source: { kind: 'huggingface', repo: 'owner/tiny-GGUF', revision: REVISION, file: 'tiny.gguf' },
  sha256: sha256(BODY),
  sizeBytes: BODY.length,
} as const satisfies PullTarget;

const withFile = (file: string): PullTarget => ({ ...TARGET, source: { ...TARGET.source, file } });

describe('pullModel', { timeout: 60_000 }, () => {
  let fixture: Fixture;
  let base: string;
  let dir: string;
  let outside: string;
  let final: string;
  let partial: string;
  let sidecar: string;

  beforeEach(async () => {
    fixture = await startFixture();
    fixture.answer(serve(BODY));
    base = await mkdtemp(join(tmpdir(), 'memfit-pull-'));
    dir = join(base, 'models');
    outside = join(base, 'outside');
    await mkdir(outside);
    final = join(dir, 'tiny-q4', 'tiny.gguf');
    partial = join(dir, '.partial', 'tiny-q4--tiny.gguf.part');
    sidecar = `${partial}.json`;
  });

  afterEach(async () => {
    await fixture.close();
    await rm(base, { recursive: true, force: true });
  });

  const pull = (target: PullTarget = TARGET, options: Partial<PullOptions> = {}) =>
    pullModel(target, { dir, client: fixture.client(), baseUrl: fixture.base, ...options });

  async function failure(run: Promise<unknown>): Promise<PullError> {
    const error = await run.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(PullError);
    return error as PullError;
  }

  /** Sends the first `CUT` bytes, and closes the socket once the client has written them. */
  async function interruptedPull(target: PullTarget = TARGET, etag = '"v1"'): Promise<PullError> {
    let open: ServerResponse | undefined;
    fixture.answer((_request, response) => {
      open = response;
      response.writeHead(200, { etag, 'content-length': BODY.length });
      response.write(BODY.subarray(0, CUT));
    });
    const error = await failure(
      pull(target, {
        onProgress: (done) => {
          if (done === CUT) open?.destroy();
        },
      }),
    );
    fixture.answer(serve(BODY, etag));
    return error;
  }

  /** Every file below `root`. The directory that holds the lock may exist; it must be empty. */
  async function filesIn(root: string): Promise<string[]> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name);
  }

  /** A partial and sidecar as an earlier attempt would have left them. */
  async function plantPartial(bytes: Uint8Array, overrides: object = {}): Promise<void> {
    await mkdir(join(dir, '.partial'), { recursive: true });
    await writeFile(partial, bytes);
    const url = `${fixture.base}/owner/tiny-GGUF/resolve/${REVISION}/tiny.gguf`;
    await writeFile(
      sidecar,
      JSON.stringify({
        url,
        sha256: TARGET.sha256,
        sizeBytes: BODY.length,
        etag: '"v1"',
        ...overrides,
      }),
    );
  }

  it('stores a verified file for the user only and leaves no partial', async () => {
    const guarded: [number, string][] = [];
    const result = await pull(TARGET, {
      guard: async (bytes, where) => {
        guarded.push([bytes, where]);
        expect(existsSync(partial)).toBe(false);
      },
    });
    expect(result).toEqual({
      path: final,
      bytes: BODY.length,
      sha256: TARGET.sha256,
      resumedFrom: null,
      verified: true,
    });
    expect(await readFile(final)).toEqual(BODY);
    expect((await stat(final)).mode & 0o777).toBe(0o600);
    for (const path of [dir, join(dir, 'tiny-q4'), join(dir, '.partial')]) {
      expect((await stat(path)).mode & 0o777).toBe(0o700);
    }
    expect(await readdir(join(dir, '.partial'))).toEqual([]);
    expect(guarded).toEqual([[BODY.length, dir]]);
    expect(fixture.seen.map((call) => call.url)).toEqual([
      `/owner/tiny-GGUF/resolve/${REVISION}/tiny.gguf`,
    ]);
  });

  it('writes nothing when the guard refuses', async () => {
    const refusal = new Error('disk full');
    await expect(pull(TARGET, { guard: () => Promise.reject(refusal) })).rejects.toBe(refusal);
    expect(existsSync(partial)).toBe(false);
    expect(existsSync(final)).toBe(false);
  });

  describe('resume', () => {
    it('continues after a cut connection', async () => {
      const error = await interruptedPull();
      expect(error).toMatchObject({ code: 'interrupted', bytesOnDisk: CUT });
      expect(await readFile(partial)).toEqual(BODY.subarray(0, CUT));
      expect((await stat(partial)).mode & 0o777).toBe(0o600);
      expect((await stat(sidecar)).mode & 0o777).toBe(0o600);
      expect(existsSync(final)).toBe(false);

      const result = await pull();
      expect(fixture.seen).toHaveLength(2);
      expect(fixture.seen[0]?.headers.range).toBeUndefined();
      expect(fixture.seen[1]?.headers).toMatchObject({
        range: `bytes=${CUT}-`,
        'if-range': '"v1"',
      });
      expect(result).toMatchObject({ resumedFrom: CUT, verified: true, bytes: BODY.length });
      expect(await readFile(final)).toEqual(BODY);
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
    });

    it('continues after an abort', async () => {
      const controller = new AbortController();
      fixture.answer((_request, response) => {
        response.writeHead(200, { 'content-length': BODY.length });
        response.write(BODY.subarray(0, CUT));
      });
      const error = await failure(
        pull(TARGET, {
          signal: controller.signal,
          onProgress: (done) => {
            if (done === CUT) controller.abort();
          },
        }),
      );
      expect(error).toMatchObject({ code: 'interrupted', bytesOnDisk: CUT });
      fixture.answer(serve(BODY));
      expect((await pull()).resumedFrom).toBe(CUT);
      expect(await readFile(final)).toEqual(BODY);
    });

    it('does not send a weak entity tag in If-Range', async () => {
      await interruptedPull(TARGET, 'W/"v1"');
      await pull();
      expect(fixture.seen[1]?.headers.range).toBe(`bytes=${CUT}-`);
      expect(fixture.seen[1]?.headers['if-range']).toBeUndefined();
    });

    it('starts over when the server ignores the range', async () => {
      await interruptedPull();
      fixture.answer((_request, response) => {
        response.writeHead(200, { 'content-length': BODY.length }).end(BODY);
      });
      expect((await pull()).resumedFrom).toBeNull();
      expect(await readFile(final)).toEqual(BODY);
    });

    it('starts over once on 416', async () => {
      await interruptedPull();
      fixture.answer((request, response) => {
        if (request.headers.range !== undefined) response.writeHead(416).end();
        else serve(BODY)(request, response);
      });
      expect((await pull()).resumedFrom).toBeNull();
      expect(fixture.seen.map((call) => call.headers.range)).toEqual([
        undefined,
        `bytes=${CUT}-`,
        undefined,
      ]);
      expect(await readFile(final)).toEqual(BODY);
    });

    it('does not loop when the server always answers 416', async () => {
      await interruptedPull();
      fixture.answer((_request, response) => response.writeHead(416).end());
      expect(await failure(pull())).toMatchObject({ code: 'http' });
      expect(fixture.seen).toHaveLength(3);
    });

    it.each([
      ['another sha256', { sha256: 'f'.repeat(64) }],
      ['another URL', { url: 'http://127.0.0.1/other' }],
      ['another size', { sizeBytes: 1 }],
      ['an entity tag that is not one', { etag: 'x\r\ny' }],
    ])('discards a partial whose sidecar has %s', async (_what, overrides) => {
      await plantPartial(Buffer.alloc(CUT), overrides);
      expect((await pull()).resumedFrom).toBeNull();
      expect(fixture.seen[0]?.headers.range).toBeUndefined();
      expect(await readFile(final)).toEqual(BODY);
    });

    it('discards a partial without a sidecar', async () => {
      await plantPartial(Buffer.alloc(CUT));
      await rm(sidecar);
      expect((await pull()).resumedFrom).toBeNull();
      expect(fixture.seen[0]?.headers.range).toBeUndefined();
    });

    it('only verifies a partial that is already complete', async () => {
      await plantPartial(BODY);
      expect(await pull()).toMatchObject({ resumedFrom: BODY.length, verified: true });
      expect(fixture.seen).toHaveLength(0);
      expect(await readFile(final)).toEqual(BODY);
    });

    it.each([
      `bytes ${CUT + 1}-${BODY.length - 1}/${BODY.length}`,
      `bytes ${CUT}-${BODY.length - 2}/${BODY.length}`,
      `bytes ${CUT}-${BODY.length - 1}/*`,
      '',
    ])('refuses the Content-Range "%s" and keeps the partial', async (range) => {
      await interruptedPull();
      fixture.answer((_request, response) => {
        response.writeHead(206, { 'content-range': range }).end(BODY.subarray(CUT));
      });
      expect(await failure(pull())).toMatchObject({ code: 'http' });
      expect(await readFile(partial)).toEqual(BODY.subarray(0, CUT));
    });
  });

  describe('verification', () => {
    it('rejects and deletes a file of the right size with other content', async () => {
      const wrong = Buffer.from(BODY);
      wrong[1000] = (wrong[1000] ?? 0) ^ 1;
      fixture.answer(serve(wrong));
      const error = await failure(pull());
      expect(error.code).toBe('sha-mismatch');
      expect(error.message).toContain(sha256(wrong));
      expect(error.message).toContain(TARGET.sha256);
      expect(existsSync(final)).toBe(false);
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
    });

    it('rejects another Content-Length before writing', async () => {
      fixture.answer(serve(BODY.subarray(0, BODY.length - 1)));
      expect(await failure(pull())).toMatchObject({ code: 'size-mismatch' });
      expect(await filesIn(dir)).toEqual([]);
    });

    it('stops at a body longer than the file', async () => {
      // Chunked, so that only the byte count can show it.
      fixture.answer((_request, response) => {
        response.writeHead(200);
        response.write(BODY);
        response.end('more');
      });
      expect(await failure(pull())).toMatchObject({ code: 'size-mismatch' });
      expect(existsSync(final)).toBe(false);
      expect(await readdir(join(dir, '.partial')).catch(() => [])).toEqual([]);
    });

    it('treats a shorter body without a length as interrupted', async () => {
      fixture.answer((_request, response) => {
        response.writeHead(200);
        response.end(BODY.subarray(0, CUT));
      });
      expect(await failure(pull())).toMatchObject({ code: 'interrupted', bytesOnDisk: CUT });
      expect(existsSync(final)).toBe(false);
    });

    it('reports an unverified file as such, with its hash', async () => {
      const { id, source } = TARGET;
      expect(await pull({ id, source })).toMatchObject({
        sha256: TARGET.sha256,
        verified: false,
      });
      expect(await readFile(final)).toEqual(BODY);
    });

    it('reports the status of an error response and writes nothing', async () => {
      fixture.answer((_request, response) => response.writeHead(404).end('no such file'));
      const error = await failure(pull());
      expect(error.code).toBe('http');
      expect(error.message).toContain('404');
      expect(await filesIn(dir)).toEqual([]);
    });
  });

  describe('safe paths', () => {
    it.each([
      '../x.gguf',
      'a/../../x.gguf',
      '/etc/x.gguf',
      'x\0.gguf',
      '.hidden.gguf',
      'a\\..\\x.gguf',
      '..',
      'x.bin',
      '',
    ])('refuses the file %j', async (file) => {
      expect(await failure(pull(withFile(file)))).toMatchObject({ code: 'unsafe-path' });
      expect(fixture.seen).toHaveLength(0);
      expect((await readdir(base)).sort()).toEqual(['outside']);
    });

    it.each(['../x.gguf', 'a/../../x.gguf', '/abs', 'x\0', '.partial', '..', ''])(
      'refuses the id %j',
      async (id) => {
        expect(await failure(pull({ ...TARGET, id }))).toMatchObject({ code: 'unsafe-path' });
        expect(fixture.seen).toHaveLength(0);
        expect((await readdir(base)).sort()).toEqual(['outside']);
      },
    );

    it.each(['tiny-q4', '.partial'])('refuses %s as a symlink to another place', async (name) => {
      await mkdir(dir);
      await symlink(outside, join(dir, name));
      expect(await failure(pull())).toMatchObject({ code: 'unsafe-path' });
      expect(fixture.seen).toHaveLength(0);
      expect(await readdir(outside)).toEqual([]);
    });

    it('refuses a dangling symlink without creating its target', async () => {
      await mkdir(dir);
      await symlink(join(outside, 'new'), join(dir, 'tiny-q4'));
      expect(await failure(pull())).toMatchObject({ code: 'unsafe-path' });
      expect(fixture.seen).toHaveLength(0);
      expect(await readdir(outside)).toEqual([]);
    });

    it.each(['partial', 'sidecar', 'final'] as const)(
      'refuses a symlink planted as the %s',
      async (which) => {
        const victim = join(outside, 'victim');
        await writeFile(victim, 'keep');
        await mkdir(join(dir, '.partial'), { recursive: true });
        await mkdir(join(dir, 'tiny-q4'));
        await symlink(victim, { partial, sidecar, final }[which]);
        expect(await failure(pull())).toMatchObject({ code: 'unsafe-path' });
        expect(fixture.seen).toHaveLength(0);
        expect(await readFile(victim, 'utf8')).toBe('keep');
      },
    );
  });

  it('shows the final name only after verification', async () => {
    const seenDuring: boolean[] = [];
    fixture.answer((request, response) => {
      seenDuring.push(existsSync(final));
      serve(BODY)(request, response);
    });
    await pull(TARGET, { onProgress: () => seenDuring.push(existsSync(final)) });
    expect(seenDuring.length).toBeGreaterThan(1);
    expect(seenDuring).not.toContain(true);
    expect(existsSync(final)).toBe(true);
  });

  describe('a file that already has the final name', () => {
    beforeEach(() => mkdir(join(dir, 'tiny-q4'), { recursive: true }));

    it('is returned without a request when it matches', async () => {
      await writeFile(final, BODY);
      expect(await pull()).toMatchObject({ path: final, resumedFrom: null, verified: true });
      expect(fixture.seen).toHaveLength(0);
    });

    it('is left alone when it does not match', async () => {
      await writeFile(final, 'mine');
      expect(await failure(pull())).toMatchObject({ code: 'exists-mismatch' });
      expect(await readFile(final, 'utf8')).toBe('mine');
      expect(fixture.seen).toHaveLength(0);
    });

    it('is not replaced when it appears during the download', async () => {
      const appear = (content: string | Buffer) => async () => {
        await writeFile(final, content);
      };
      expect(await failure(pull(TARGET, { guard: appear('mine') }))).toMatchObject({
        code: 'exists-mismatch',
      });
      expect(await readFile(final, 'utf8')).toBe('mine');
      await rm(final);
      await rm(join(dir, '.partial'), { recursive: true });
      expect((await pull(TARGET, { guard: appear(BODY) })).path).toBe(final);
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
    });
  });

  it('passes a network refusal through and creates nothing', async () => {
    await expect(pull(TARGET, { client: fixture.client(true) })).rejects.toBeInstanceOf(
      NetOfflineError,
    );
    // The default allow-list does not contain the fixture.
    const strict = createNetClient({ offline: false, log: memoryLog() });
    await expect(pull(TARGET, { client: strict })).rejects.toBeInstanceOf(NetHostError);
    expect(fixture.seen).toHaveLength(0);
    expect(await filesIn(dir)).toEqual([]);
  });

  describe('two pulls of the same file', () => {
    const lock = (): string => `${partial}.lock`;

    it('refuses the second while the first is running, and frees the lock afterwards', async () => {
      let second: Promise<PullError> | undefined;
      const first = await pull(TARGET, {
        guard: () => {
          // The first pull holds the lock here, before its first byte is written.
          second = failure(pull());
          return second.then(() => undefined);
        },
      });
      expect(first.path).toBe(final);
      expect(await second).toMatchObject({ code: 'busy' });
      expect((await second)?.message).toContain(`process ${process.pid} is pulling this file`);
      expect(fixture.seen).toHaveLength(1);
      expect(await readFile(final)).toEqual(BODY);
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
    });

    it('frees the lock after a failed pull', async () => {
      fixture.answer((_request, response) => response.writeHead(404).end());
      expect(await failure(pull())).toMatchObject({ code: 'http' });
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
      fixture.answer(serve(BODY));
      expect((await pull()).path).toBe(final);
    });

    it.each([
      ['a process that is gone', '2147483646\n'],
      ['no process', 'not a pid\n'],
    ])('takes over a lock that names %s', async (_what, content) => {
      await mkdir(join(dir, '.partial'), { recursive: true });
      await writeFile(lock(), content);
      expect((await pull()).path).toBe(final);
      expect(await readdir(join(dir, '.partial'))).toEqual([]);
    });

    it('refuses a symlink planted as the lock', async () => {
      await mkdir(join(dir, '.partial'), { recursive: true });
      await writeFile(join(outside, 'pid'), `${process.pid}\n`);
      await symlink(join(outside, 'pid'), lock());
      expect(await failure(pull())).toMatchObject({ code: 'unsafe-path' });
      expect(fixture.seen).toHaveLength(0);
      expect(await readdir(outside)).toEqual(['pid']);
    });
  });
});
