import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCommand, TOOL_PATHS, type RunCommand, type RunResult } from '@memfit/footprint';
import { refusingRun } from './fakes.ts';
import { parseResidencyPct, prepareCacheState, VMTOUCH_MAX_FILE } from './residency.ts';

const VMTOUCH = '/opt/homebrew/bin/vmtouch';
const MODEL = '/models/m.gguf';

function vmtouchOutput(resident: number, total: number): string {
  return [
    `           Files: 1`,
    `     Directories: 0`,
    `  Resident Pages: ${resident}/${total}  1G/4G  25%`,
    `         Elapsed: 0.01 seconds`,
    '',
  ].join('\n');
}

const ok = (stdout = ''): RunResult => ({ status: 'ok', stdout, detail: '' });
const failed = (detail: string): RunResult => ({ status: 'failed', stdout: '', detail });

/**
 * A fake vmtouch: `-e` and `-t` change the resident share as configured, a plain call reports
 * it. Records every call.
 */
function fakeVmtouch(options: {
  resident: number;
  afterEvict?: number;
  afterTouch?: number;
  evict?: RunResult;
  touch?: RunResult;
}): { run: RunCommand; calls: string[][] } {
  const calls: string[][] = [];
  const total = 10_000;
  let resident = options.resident;
  const run: RunCommand = (file, args) => {
    calls.push([file, ...args]);
    if (args.includes('-e')) {
      const result = options.evict ?? ok();
      if (result.status === 'ok') resident = options.afterEvict ?? 0;
      return Promise.resolve(result);
    }
    if (args.includes('-t')) {
      const result = options.touch ?? ok();
      if (result.status === 'ok') resident = options.afterTouch ?? total;
      return Promise.resolve(result);
    }
    return Promise.resolve(ok(vmtouchOutput(resident, total)));
  };
  return { run, calls };
}

describe('parseResidencyPct', () => {
  it('reads the resident share from vmtouch output', () => {
    expect(parseResidencyPct(vmtouchOutput(2_500, 10_000))).toBe(25);
    expect(parseResidencyPct(vmtouchOutput(1, 3))).toBe(33.33);
    expect(parseResidencyPct(vmtouchOutput(10, 10))).toBe(100);
  });

  it('is null without the line or for a skipped (0/0) file', () => {
    expect(parseResidencyPct('')).toBeNull();
    expect(parseResidencyPct(vmtouchOutput(0, 0))).toBeNull();
  });
});

describe('prepareCacheState', () => {
  it('AC1: cold after a verified eviction is labelled cold with method vmtouch-e', async () => {
    const vmtouch = fakeVmtouch({ resident: 8_000, afterEvict: 50 });
    await expect(prepareCacheState('cold', MODEL, VMTOUCH, vmtouch.run)).resolves.toEqual({
      cache: { state: 'cold', residencyBeforePct: 0.5, method: 'vmtouch-e' },
      reasons: [],
    });
    expect(vmtouch.calls).toEqual([
      [VMTOUCH, '-e', '-f', '-m', VMTOUCH_MAX_FILE, MODEL],
      [VMTOUCH, '-f', '-m', VMTOUCH_MAX_FILE, MODEL],
    ]);
  });

  it('AC1: even an already cold file is evicted and verified', async () => {
    const vmtouch = fakeVmtouch({ resident: 0 });
    await expect(prepareCacheState('cold', MODEL, VMTOUCH, vmtouch.run)).resolves.toEqual({
      cache: { state: 'cold', residencyBeforePct: 0, method: 'vmtouch-e' },
      reasons: [],
    });
    expect(vmtouch.calls).toHaveLength(2);
  });

  it('AC1: a failed eviction is never cold', async () => {
    const vmtouch = fakeVmtouch({ resident: 9_000, evict: failed('vmtouch: permission denied') });
    const prepared = await prepareCacheState('cold', MODEL, VMTOUCH, vmtouch.run);
    expect(prepared.cache).toEqual({ state: 'warm', residencyBeforePct: 90, method: 'none' });
    expect(prepared.reasons).toEqual([
      'cache: cold not reached (vmtouch: permission denied); run `sudo purge` yourself, ' +
        'then rerun the benchmark',
    ]);
  });

  it('AC1: an eviction that leaves pages resident is never cold', async () => {
    const vmtouch = fakeVmtouch({ resident: 9_000, afterEvict: 300 });
    const prepared = await prepareCacheState('cold', MODEL, VMTOUCH, vmtouch.run);
    expect(prepared.cache).toEqual({ state: 'warm', residencyBeforePct: 3, method: 'vmtouch-e' });
    expect(prepared.reasons[0]).toMatch(/^cache: cold not reached \(3 % still resident\)/);
  });

  it('AC1: an eviction that cannot be verified is never cold', async () => {
    const calls: string[][] = [];
    const run: RunCommand = (file, args) => {
      calls.push([file, ...args]);
      return Promise.resolve(args.includes('-e') ? ok() : failed('vmtouch: crashed'));
    };
    const prepared = await prepareCacheState('cold', MODEL, VMTOUCH, run);
    expect(prepared.cache).toEqual({
      state: 'warm',
      residencyBeforePct: null,
      method: 'vmtouch-e',
    });
    expect(prepared.reasons[0]).toMatch(/^cache: cold not reached \(unknown still resident\)/);
  });

  it('AC1: cold without vmtouch is warm with a reason and runs nothing', async () => {
    const calls: string[] = [];
    const run: RunCommand = (file) => {
      calls.push(file);
      return refusingRun(file, []);
    };
    const prepared = await prepareCacheState('cold', MODEL, null, run);
    expect(prepared.cache).toEqual({ state: 'warm', residencyBeforePct: null, method: 'none' });
    expect(prepared.reasons).toEqual([
      'cache: cold requested, residency cannot be verified; install vmtouch ' +
        '(brew install vmtouch) so the eviction can be done and verified',
    ]);
    expect(calls).toEqual([]);
  });

  it('AC1: reference after a verified load is labelled reference', async () => {
    const vmtouch = fakeVmtouch({ resident: 1_000, afterTouch: 9_950 });
    await expect(prepareCacheState('reference', MODEL, VMTOUCH, vmtouch.run)).resolves.toEqual({
      cache: { state: 'reference', residencyBeforePct: 99.5, method: 'none' },
      reasons: [],
    });
    expect(vmtouch.calls[0]).toEqual([VMTOUCH, '-t', '-f', '-m', VMTOUCH_MAX_FILE, MODEL]);
  });

  it('AC1: a partial load is warm with a reason, not reference', async () => {
    const vmtouch = fakeVmtouch({ resident: 1_000, afterTouch: 7_000 });
    const prepared = await prepareCacheState('reference', MODEL, VMTOUCH, vmtouch.run);
    expect(prepared.cache).toEqual({ state: 'warm', residencyBeforePct: 70, method: 'none' });
    expect(prepared.reasons).toEqual([
      'cache: reference not reached (70 % resident); free memory and rerun the benchmark',
    ]);
    const missing = await prepareCacheState('reference', MODEL, null, refusingRun);
    expect(missing.cache.state).toBe('warm');
    expect(missing.reasons[0]).toMatch(/^cache: reference requested, residency cannot be/);
  });

  it('AC1: warm and uncached are only measured and keep their label', async () => {
    const vmtouch = fakeVmtouch({ resident: 4_200 });
    await expect(prepareCacheState('warm', MODEL, VMTOUCH, vmtouch.run)).resolves.toEqual({
      cache: { state: 'warm', residencyBeforePct: 42, method: 'none' },
      reasons: [],
    });
    await expect(prepareCacheState('uncached', MODEL, VMTOUCH, vmtouch.run)).resolves.toEqual({
      cache: { state: 'uncached', residencyBeforePct: 42, method: 'none' },
      reasons: [],
    });
    expect(vmtouch.calls.every((call) => !call.includes('-e') && !call.includes('-t'))).toBe(true);
    await expect(prepareCacheState('warm', MODEL, null, refusingRun)).resolves.toEqual({
      cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
      reasons: [],
    });
  });
});

const installed = TOOL_PATHS.vmtouch.find((path) => existsSync(path));

describe.skipIf(installed === undefined)('P0-35 AC4: with the installed vmtouch', () => {
  it('measures a linked file, a directory and a directory of links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'memfit-vmtouch-'));
    try {
      const models = join(root, 'models');
      const links = join(root, 'links');
      await mkdir(models);
      await mkdir(links);
      await writeFile(join(models, 'm.gguf'), Buffer.alloc(256 * 1024, 1));
      await symlink(join(models, 'm.gguf'), join(links, 'm.gguf'));
      for (const model of [join(links, 'm.gguf'), models, links]) {
        const { cache } = await prepareCacheState('warm', model, installed ?? '', runCommand);
        // `null` is what an unfollowed link gives: 0 of 0 pages.
        expect(cache.residencyBeforePct, model).not.toBeNull();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
