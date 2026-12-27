import { appendFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NetCall } from '@memfit/contracts';
import { defaultLogPath, fileLog } from '@memfit/net';
import { NET_USAGE, runNet } from './net.ts';

const call = (n: number, change: Partial<NetCall> = {}): NetCall => ({
  schema: 'memfit.net-call/1',
  at: `2026-12-27T09:30:0${n}.000Z`,
  purpose: 'model-download',
  method: 'GET',
  scheme: 'https',
  host: 'models.example.org',
  path: `/org/model/${n}.gguf`,
  outcome: 'response',
  status: 206,
  bytesSent: 0,
  bytesReceived: 1234,
  durationMs: 12.6,
  ...change,
});
const CALLS = [call(1), call(2, { outcome: 'refused-offline', status: null }), call(3)];

let home = '';
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'memfit-net-cli-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function writeCalls(): Promise<void> {
  const log = fileLog(defaultLogPath(home));
  for (const entry of CALLS) await log.append(entry);
}

async function run(...args: string[]) {
  let out = '';
  let err = '';
  const io = { stdout: (t: string) => void (out += t), stderr: (t: string) => void (err += t) };
  return { code: await runNet(args, io, { home }), out, err };
}

describe('memfit net log', () => {
  it('prints every call with what was sent and received', async () => {
    await writeCalls();
    const { code, out, err } = await run('log');
    expect([code, err]).toEqual([0, '']);
    const [header, ...rows] = out.trimEnd().split('\n');
    expect(header?.split(/ {2,}/)).toEqual([
      'TIME',
      'PURPOSE',
      'OUTCOME',
      'STATUS',
      'SENT',
      'RECEIVED',
      'DURATION',
      'CALL',
    ]);
    expect(rows.map((line) => line.split(/ {2,}/))).toEqual(
      CALLS.map((entry) => [
        entry.at,
        'model-download',
        entry.outcome,
        entry.status === null ? '-' : '206',
        '0',
        '1234',
        '13 ms',
        `GET https://models.example.org${entry.path}`,
      ]),
    );
  });

  it('prints the logged lines unchanged with --json', async () => {
    await writeCalls();
    const { code, out } = await run('log', '--json');
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({ calls: CALLS, invalidLines: [] });
  });

  it('keeps the last calls with --tail', async () => {
    await writeCalls();
    for (const [tail, expected] of [
      ['2', CALLS.slice(1)],
      ['9', CALLS],
    ] as const) {
      const { out } = await run('log', '--tail', tail, '--json');
      expect(JSON.parse(out)).toMatchObject({ calls: expected });
    }
  });

  it('shows an empty log for a missing file and creates nothing', async () => {
    const plain = await run('log');
    expect([plain.code, plain.out]).toEqual([0, '']);
    expect(plain.err).toContain('No calls');
    expect(JSON.parse((await run('log', '--json')).out)).toEqual({ calls: [], invalidLines: [] });
    expect(await readdir(home)).toEqual([]);
  });

  it('reports a line that is not a call by its number only, and exits 1', async () => {
    await writeCalls();
    const bad = { ...call(4), path: '/model.gguf?token=hidden' };
    await appendFile(defaultLogPath(home), `${JSON.stringify(bad)}\n`);
    for (const args of [['log'], ['log', '--json'], ['log', '--tail', '1']]) {
      const { code, out, err } = await run(...args);
      expect(code).toBe(1);
      expect(err).toContain('line 4');
      expect(out + err).not.toContain('hidden');
      expect(out).toContain('/org/model/3.gguf');
    }
  });

  it('sends no control character of a log line to the terminal', async () => {
    await fileLog(defaultLogPath(home)).append(call(1, { path: '/a\x1b[2J\x9bb' }));
    for (const args of [['log'], ['log', '--json']]) {
      // eslint-disable-next-line no-control-regex
      expect((await run(...args)).out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
    }
  });

  it('exits 1 when the log cannot be read', async () => {
    await mkdir(defaultLogPath(home), { recursive: true });
    const { code, err } = await run('log');
    expect(code).toBe(1);
    expect(err).toContain('cannot read the call log');
  });

  it('exits 2 on wrong arguments and prints help on request', async () => {
    for (const args of [
      [],
      ['show'],
      ['log', 'x'],
      ['log', '--tail', '0'],
      ['log', '--tail', '1.5'],
      ['log', '--tail=-1'],
      ['log', '--tail'],
      ['log', '--nope'],
    ]) {
      const { code, out } = await run(...args);
      expect([args, code, out]).toEqual([args, 2, '']);
    }
    expect(await run('--help')).toEqual({ code: 0, out: NET_USAGE, err: '' });
  });
});
