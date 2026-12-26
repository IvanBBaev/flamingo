import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FREE_SPACE_FLOOR_BYTES, checkFreeSpace, findCatalogue } from '@memfit/models';
import { createNetClient, memoryLog } from '@memfit/net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { PULL_USAGE, runPull } from './pull.ts';

const BODY = Buffer.alloc(100_000, 'memfit pull test');
const SHA256 = createHash('sha256').update(BODY).digest('hex');
const REVISION = '0123456789ab'.padEnd(40, 'c');
const SPEC = `hf:Some-Owner/Tiny_GGUF@${REVISION}/sub/Tiny Q4.gguf`;
const UNVERIFIED_ID = 'unverified-some-owner-tiny_gguf-0123456789ab-sub-tiny-q4';

describe('memfit pull', { timeout: 60_000 }, () => {
  let server: Server;
  let host: string;
  let requests: string[];
  let sentBytes: number;
  let home: string;
  /** The catalogue the command is given; a test may replace or remove it. */
  let catalogue: string | undefined;
  /** Permissive unless a test replaces it: the real disk does not matter here. */
  let guard: (bytes: number, dir: string) => Promise<void>;

  beforeEach(async () => {
    guard = () => Promise.resolve();
    requests = [];
    sentBytes = BODY.length;
    server = createServer((request, response) => {
      requests.push(request.url ?? '');
      response.writeHead(200, { 'content-length': BODY.length });
      if (sentBytes === BODY.length) response.end(BODY);
      else response.write(BODY.subarray(0, sentBytes), () => response.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-pull-'));
    catalogue = join(home, 'catalogue.json');
    await writeFile(
      catalogue,
      JSON.stringify({
        schema: 'memfit.catalogue/1',
        models: [
          {
            id: 'tiny-q4',
            name: 'Tiny (Q4)',
            source: {
              kind: 'huggingface',
              repo: 'owner/tiny',
              revision: REVISION,
              file: 'tiny.gguf',
            },
            sha256: SHA256,
            sizeBytes: BODY.length,
            quantisation: 'Q4_K_M',
            licence: 'Apache-2.0',
            licenceUrl: 'https://example.org/LICENSE',
          },
        ],
      }),
    );
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
    await rm(home, { recursive: true, force: true });
  });

  async function run(...args: string[]) {
    let stdout = '';
    let stderr = '';
    const code = await runPull(
      args,
      {
        stdout: (text) => void (stdout += text),
        stderr: (text) => void (stderr += text),
      },
      {
        home,
        guard,
        baseUrl: `http://${host}`,
        createClient: (offline) =>
          createNetClient({
            offline,
            log: memoryLog(),
            calls: [{ purpose: 'model-download', command: 'test', hosts: [host] }],
          }),
        ...(catalogue === undefined ? {} : { catalogueFile: catalogue }),
      },
    );
    return { code, stdout, stderr };
  }

  it('prints its usage', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, stdout: PULL_USAGE, stderr: '' });
  });

  it('lists the shipped catalogue without a request', async () => {
    catalogue = findCatalogue();
    expect(catalogue).toBeDefined();
    const { code, stdout } = await run('--list');
    expect(code).toBe(EXIT.ok);
    const lines = stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(
      /^qwen3-1\.7b-q4_k_m +Qwen3 1\.7B \(Q4_K_M\) +Q4_K_M +1\.03 GiB +Apache-2\.0$/,
    );
    const column = lines[0]?.indexOf('LICENCE');
    expect(lines.slice(1).map((line) => line.indexOf('Apache-2.0'))).toEqual([column, column]);
    expect(requests).toEqual([]);
  });

  it('lists the catalogue as JSON without a request', async () => {
    const { code, stdout } = await run('--list', '--json');
    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(stdout)).toMatchObject({
      models: [
        {
          id: 'tiny-q4',
          name: 'Tiny (Q4)',
          quantisation: 'Q4_K_M',
          sizeBytes: BODY.length,
          licence: 'Apache-2.0',
        },
      ],
    });
    expect(requests).toEqual([]);
  });

  it('downloads a catalogue model and names its licence first', async () => {
    const { code, stdout, stderr } = await run('tiny-q4');
    const path = join(home, '.memfit', 'models', 'tiny-q4', 'tiny.gguf');
    expect(code).toBe(EXIT.ok);
    expect(stdout).toBe(`${path}\n`);
    expect(await readFile(path)).toEqual(BODY);
    expect(stderr).toMatch(
      /^Tiny \(Q4\)\nFile: tiny\.gguf \(0\.00 GiB\)\nLicence: Apache-2\.0, https:\/\/example\.org\/LICENSE\n/,
    );
    expect(stderr).toContain('100 %');
    expect(stderr.split('\n').filter((line) => line.includes(' %')).length).toBeLessThanOrEqual(20);
  });

  it('stores under --dir', async () => {
    const dir = join(home, 'elsewhere');
    const { stdout } = await run('tiny-q4', '--dir', dir);
    expect(stdout).toBe(`${join(dir, 'tiny-q4', 'tiny.gguf')}\n`);
    expect(existsSync(join(home, '.memfit'))).toBe(false);
  });

  it('exits 2 and writes nothing when the disk would get too full', async () => {
    guard = (bytes, dir) =>
      checkFreeSpace(bytes, dir, {
        // One byte too few.
        statfs: () =>
          Promise.resolve({ bavail: FREE_SPACE_FLOOR_BYTES + BODY.length - 1, bsize: 1 }),
      });
    const { code, stdout, stderr } = await run('tiny-q4');
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain('memfit pull: not enough free space');
    expect(stderr).toContain('10.00 GiB must stay free');
    const models = join(home, '.memfit', 'models');
    const entries = await readdir(models, { recursive: true, withFileTypes: true });
    expect(entries.filter((entry) => !entry.isDirectory())).toEqual([]);
    expect(existsSync(join(models, 'tiny-q4', 'tiny.gguf'))).toBe(false);
  });

  it('says how to continue an interrupted download', async () => {
    sentBytes = 10_000;
    const { code, stdout, stderr } = await run('tiny-q4');
    expect(code).toBe(EXIT.failure);
    expect(stdout).toBe('');
    expect(stderr).toContain('run the same command again to resume');
  });

  it('refuses a model outside the catalogue without the flag', async () => {
    const { code, stderr } = await run(SPEC);
    expect(code).toBe(EXIT.usage);
    expect(stderr).toContain('not a catalogue model');
    expect(stderr).toContain('--allow-unverified');
    expect(requests).toEqual([]);
  });

  it('downloads an unverified model with a warning and its sha256', async () => {
    const { code, stdout, stderr } = await run(SPEC, '--allow-unverified');
    expect(code).toBe(EXIT.ok);
    expect(stdout).toBe(`${join(home, '.memfit', 'models', UNVERIFIED_ID, 'Tiny Q4.gguf')}\n`);
    expect(requests).toEqual([`/Some-Owner/Tiny_GGUF/resolve/${REVISION}/sub/Tiny%20Q4.gguf`]);
    expect(stderr).toContain('has not checked the licence or the content');
    expect(stderr).toContain('https://huggingface.co/Some-Owner/Tiny_GGUF\n');
    expect(stderr).toContain(`sha256: ${SHA256} (not checked`);
  });

  it('checks an unverified model against --sha256', async () => {
    const wrong = await run(SPEC, '--allow-unverified', '--sha256', 'f'.repeat(64));
    expect(wrong.code).toBe(EXIT.failure);
    expect(wrong.stderr).toContain(SHA256);
    expect(wrong.stdout).toBe('');
    const right = await run(SPEC, '--allow-unverified', '--sha256', SHA256.toUpperCase());
    expect(right.code).toBe(EXIT.ok);
    expect(right.stderr).toContain('matches --sha256');
  });

  it('makes no request with --offline', async () => {
    const { code, stderr } = await run('tiny-q4', '--offline');
    expect(code).toBe(EXIT.usage);
    expect(stderr).toContain('offline');
    expect(requests).toEqual([]);
    const models = join(home, '.memfit', 'models');
    expect(await readdir(models)).toEqual(['.partial']);
    expect(await readdir(join(models, '.partial'))).toEqual([]);
  });

  it.each([
    ['no model', []],
    ['two models', ['a', 'b']],
    ['an unknown id', ['no-such-model']],
    ['an unknown flag', ['--nope']],
    ['a flag without its value', ['tiny-q4', '--dir']],
    ['an empty value', ['tiny-q4', '--dir=']],
    ['a model with --list', ['tiny-q4', '--list']],
    ['--json without --list', ['tiny-q4', '--json']],
    ['a branch as the revision', ['hf:o/r@main/x.gguf', '--allow-unverified']],
    ['a malformed hf: spec', ['hf:o/r/x.gguf', '--allow-unverified']],
    ['a path traversal', [`hf:o/r@${REVISION}/../../x.gguf`, '--allow-unverified']],
    ['--sha256 without the flag', [SPEC, '--sha256', SHA256]],
    ['--sha256 for a catalogue model', ['tiny-q4', '--allow-unverified', '--sha256', SHA256]],
    ['a short --sha256', [SPEC, '--allow-unverified', '--sha256', 'abc']],
  ])('exits 2 for %s', async (_what, args) => {
    const { code, stdout, stderr } = await run(...args);
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain('memfit pull: ');
    expect(requests).toEqual([]);
  });

  it('reports a catalogue that cannot be read or is not installed', async () => {
    catalogue = join(home, 'none.json');
    const unreadable = await run('tiny-q4');
    expect(unreadable.code).toBe(EXIT.failure);
    expect(unreadable.stderr).toContain('none.json: cannot be read');
    catalogue = undefined;
    const missing = await run('--list');
    expect(missing.code).toBe(EXIT.failure);
    expect(missing.stderr).toContain('the model catalogue is missing from this install');
  });

  it('has no flag that names another catalogue', async () => {
    const { code, stderr } = await run('tiny-q4', '--catalogue', join(home, 'catalogue.json'));
    expect(code).toBe(EXIT.usage);
    expect(stderr).toContain('--catalogue');
    expect(requests).toEqual([]);
  });

  it('exits 2 while another process pulls the same file', async () => {
    const partials = join(home, '.memfit', 'models', '.partial');
    await mkdir(partials, { recursive: true });
    // This process is alive, so the lock is not taken over.
    await writeFile(join(partials, 'tiny-q4--tiny.gguf.part.lock'), `${process.pid}\n`);
    const { code, stdout, stderr } = await run('tiny-q4');
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain(`process ${process.pid} is pulling this file`);
    expect(requests).toEqual([]);
  });
});
