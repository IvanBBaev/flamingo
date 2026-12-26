import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { cleanOutput } from './guarded.ts';
import { jetsamReader, parseJetsamReport } from './jetsam.ts';

let dir = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-jetsam-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The shape of a macOS jetsam report, with made-up processes: only the killed one has a reason. */
const REPORT =
  JSON.stringify({ bug_type: '298', os_version: 'macOS 26.1' }) +
  '\n' +
  JSON.stringify({
    largestProcess: 'engine-under-test',
    processes: [
      { name: 'bystander', pid: 4001, rpages: 10, states: ['active'] },
      { name: 'engine-under-test', pid: 4002, rpages: 900000, reason: 'vm-pageshortage' },
    ],
  });

it('reads the reason of the killed process only', () => {
  expect(parseJetsamReport(REPORT, 4002)).toBe('vm-pageshortage');
  expect(parseJetsamReport(REPORT, 4001)).toBeNull();
  expect(parseJetsamReport(REPORT, 9)).toBeNull();
  for (const text of ['', 'not json\nat all', '{}\n{}', '{}\nnull', '{}\n{"processes":[null]}']) {
    expect(parseJetsamReport(text, 4002)).toBeNull();
  }
});

it('takes a report written during the run, and no older one', async () => {
  const reports = join(dir, 'reports');
  await mkdir(reports);
  await writeFile(join(reports, 'other-2026.ips'), REPORT);
  const old = join(reports, 'JetsamEvent-2026-01-01-000000.ips');
  await writeFile(old, REPORT);
  await utimes(old, new Date(1000), new Date(1000));
  const read = jetsamReader(reports, 0);
  expect(await read(4002, 5000)).toBeNull();
  await writeFile(join(reports, 'JetsamEvent-2026-01-02-000000.ips'), REPORT);
  expect(await read(4002, 5000)).toBe('vm-pageshortage');
  expect(await read(4001, 5000)).toBeNull();
});

it('has no answer without the directory', async () => {
  expect(await jetsamReader(join(dir, 'missing'), 0)(4002, 0)).toBeNull();
});

it('replaces the home directory and drops the cut first line of a full tail', () => {
  expect(cleanOutput('load /Users/someone/m.gguf\nfailed\n', '/Users/someone')).toBe(
    'load ~/m.gguf\nfailed',
  );
  const cut = `sers/someone/m.gguf\n${'x'.repeat(4080)}\n/Users/someone/a`;
  expect(cleanOutput(cut, '/Users/someone')).toBe(`${'x'.repeat(4080)}\n~/a`);
  expect(cleanOutput('y'.repeat(4096), '/Users/someone')).toBe('');
});
