import { appendFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NetCall } from '@memfit/contracts';
import { defaultLogPath, fileLog, memoryLog, readCallLog } from '../src/index.ts';

const CALL: NetCall = {
  schema: 'memfit.net-call/1',
  at: '2026-12-24T09:30:00.000Z',
  purpose: 'model-download',
  method: 'GET',
  scheme: 'https',
  host: 'models.example.org',
  path: '/org/model/resolve/abc/model.gguf',
  outcome: 'response',
  status: 200,
  bytesSent: 0,
  bytesReceived: 10,
  durationMs: 12.5,
};

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function home(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-net-'));
  dirs.push(dir);
  return dir;
}

describe('fileLog', () => {
  it('appends one JSON line per call under ~/.memfit/logs', async () => {
    const path = defaultLogPath(await home());
    expect(path.endsWith(join('.memfit', 'logs', 'net.jsonl'))).toBe(true);
    const log = fileLog(path);
    await log.open();
    await log.append(CALL);
    await log.append({ ...CALL, outcome: 'refused-offline', status: null });
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    expect(lines.map((line) => JSON.parse(line) as NetCall)).toEqual([
      CALL,
      { ...CALL, outcome: 'refused-offline', status: null },
    ]);
  });

  it('keeps the log readable by the user only', async () => {
    const path = defaultLogPath(await home());
    await fileLog(path).append(CALL);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, '..'))).mode & 0o777).toBe(0o700);
  });

  it('writes nothing that is not a NetCall', async () => {
    const path = defaultLogPath(await home());
    const log = fileLog(path);
    await log.open();
    const withQuery = { ...CALL, path: '/model.gguf?token=abc' };
    await expect(log.append(withQuery)).rejects.toThrow();
    await expect(log.append({ ...CALL, headers: { cookie: 'x' } } as NetCall)).rejects.toThrow();
    expect(await readFile(path, 'utf8')).toBe('');
  });

  it('fails to open when the directory cannot be created', async () => {
    const dir = await home();
    const blocker = join(dir, 'file');
    await fileLog(blocker).append(CALL);
    await expect(fileLog(join(blocker, 'logs', 'net.jsonl')).open()).rejects.toThrow();
  });
});

describe('readCallLog', () => {
  it('returns the calls in order and the numbers of the lines that are not one', async () => {
    const path = defaultLogPath(await home());
    const second = { ...CALL, outcome: 'refused-offline', status: null } as const;
    await fileLog(path).append(CALL);
    await appendFile(path, `not json\n${JSON.stringify({ ...CALL, headers: {} })}\n`);
    await fileLog(path).append(second);
    expect(await readCallLog(path)).toEqual({ calls: [CALL, second], invalidLines: [2, 3] });
  });

  it('treats a missing file as an empty log and does not create it', async () => {
    const path = defaultLogPath(await home());
    expect(await readCallLog(path)).toEqual({ calls: [], invalidLines: [] });
    await expect(stat(path)).rejects.toThrow();
  });

  it('fails when the log cannot be read', async () => {
    await expect(readCallLog(await home())).rejects.toThrow();
  });
});

describe('memoryLog', () => {
  it('keeps valid calls and rejects the rest', async () => {
    const log = memoryLog();
    await log.open();
    await log.append(CALL);
    await expect(log.append({ ...CALL, status: null })).rejects.toThrow();
    expect(log.calls).toEqual([CALL]);
  });
});
