import { DEFAULT_FILLER_SHAPE } from '../phases/cache/gguf-filler.ts';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { loadRecipe } from '@memfit/recipes';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import type { HostReport } from '@memfit/contracts';
import { fakeBallastTools, fakeSweepTools, vmStatText } from '../phases/cache/fakes.ts';
import { findOrphans } from '../phases/cache/sweep.ts';
import { ballastBytes, GIB } from '../phases/cache/ballast-size.ts';
import { defaultCollaborators } from './index.ts';
import { dryRun, dryRunSchema, formatDryRun, readRecords } from './dry-run.ts';

const host: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: 24 * GIB,
  wireLimitBytes: 18 * GIB,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 200 * GIB,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: '/fake/vmtouch', llamaServer: null },
};
const never = vi.fn(() => {
  throw new Error('unexpected side effect');
});
const c = {
  ...defaultCollaborators(),
  openEngine: never,
  cache: never,
  writeRecord: never,
  freeMemory: () => 8 * GIB,
  loadAvg1: () => 0,
  probeHost: async () => host,
};
const flags = {
  recipe: FAKE_ENGINE_RECIPE,
  model: fileURLToPath(import.meta.url),
  ctx: 2048,
  reps: 3,
  parity: false,
  out: 'results',
};
const tools = {
  loadRecipe,
  executable: async () => true,
  probeVersion: async () => '1.0',
  port: async () => 9001,
  records: async () => [],
  orphans: async () => [],
  ballast: () =>
    fakeBallastTools({
      shape: DEFAULT_FILLER_SHAPE,
      startLlama: never,
      startVmtouchLock: never,
      mkdir: never,
      writeFiller: never,
      run: async (file) => ({
        status: 'ok',
        detail: '',
        stdout: file.endsWith('vm_stat')
          ? vmStatText({ wired: 65536, anonymous: 65536 })
          : String(16 * GIB),
      }),
    }),
};

it('reports swap without taking a lock, starting engines, preparing cache or writing a record', async () => {
  const out = await mkdtemp(join(tmpdir(), 'memfit-plan-'));
  try {
    const plan = await dryRun(
      { ...flags, out },
      {
        ...c,
        lockPath: join(out, 'bench.lock'),
        probeHost: async () => ({ ...host, swapUsedBytes: GIB }),
      },
      { ...tools, records: readRecords },
    );
    expect(plan.status).toBe('INVALID');
    expect(plan.reasons).toEqual(['swap in use at start: 1024 MiB']);
    expect(await readdir(out)).toEqual([]);
    expect(never).not.toHaveBeenCalled();
    expect(dryRunSchema.parse(JSON.parse(formatDryRun(plan, true)))).toEqual(plan);
    expect(formatDryRun(plan).replaceAll(flags.model, '<model>')).toMatchSnapshot();
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

it('uses the real sizing rule and checks the wire limit without placing ballast', async () => {
  const plan = await dryRun({ ...flags, enforcedGb: 8 }, c, tools);
  expect(plan.status).toBe('valid');
  expect(plan.ballast).toMatchObject({
    targetBytes: ballastBytes(24 * GIB, 8 * GIB, 2 * GIB),
    wireLimitBytes: 16 * GIB,
    wireCheck: 'pass',
  });
  const failed = await dryRun({ ...flags, enforcedGb: 4 }, c, tools);
  expect(failed.status).toBe('INVALID');
  expect(failed.ballast?.wireCheck).toBe('fail');
  expect(never).not.toHaveBeenCalled();
});

it('reports missing engine and only requires vmtouch for runnable cold workloads', async () => {
  const bare = {
    ...c,
    probeHost: async () => ({ ...host, tools: { ...host.tools, vmtouch: null } }),
  };
  const warm = await dryRun(flags, bare, tools);
  expect(warm.status).toBe('valid');
  const cold = await dryRun({ ...flags, ctx: 32768 }, bare, {
    ...tools,
    executable: async () => false,
  });
  expect(cold.reasons).toHaveLength(2);
  expect(cold.tools.engine.found).toBe(false);
  expect(cold.reasons.join(' ')).toContain('install vmtouch');
});

it('ignores malformed and unrelated JSON when looking up timings', async () => {
  const out = await mkdtemp(join(tmpdir(), 'memfit-history-'));
  try {
    await writeFile(join(out, 'partial.json'), '{');
    await writeFile(join(out, 'other.json'), '{}');
    expect(await readRecords(out)).toEqual([]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

it('P0-30: shows the version check and fails its pre-flight on an out-of-range engine', async () => {
  const unchecked = await dryRun(flags, c, tools);
  expect(unchecked.versions).toEqual({ range: 'fixture', check: 'unchecked' });
  const ranged = async (versions: string, version: string | null) =>
    dryRun(flags, c, {
      ...tools,
      loadRecipe: async (path: string) => ({ ...(await loadRecipe(path)), versions }),
      probeVersion: async () => version,
    });
  const inRange = await ranged('>=1.0.0 <1.1.0', '1.0.5');
  expect(inRange.status).toBe('valid');
  expect(inRange.versions.check).toBe('in-range');
  const outside = await ranged('>=1.0.0 <1.1.0', '1.1.0');
  expect(outside.status).toBe('INVALID');
  expect(outside.versions).toEqual({ range: '>=1.0.0 <1.1.0', check: 'out-of-range' });
  expect(outside.reasons).toEqual([
    'engine version 1.1.0 is outside the recipe range >=1.0.0 <1.1.0',
  ]);
  expect(formatDryRun(outside)).toContain('Recipe versions: >=1.0.0 <1.1.0 (out-of-range)');
  expect((await ranged('>=1.0.0', null)).versions.check).toBe('unchecked');
  expect(never).not.toHaveBeenCalled();
});

it('P0-31: lists orphaned ballast and removes nothing', async () => {
  const lockPath = '/h/.memfit/bench.lock';
  const filler = '/h/.memfit/run/ballast-77-1.gguf';
  const sweep = fakeSweepTools({
    listFiles: async (dir) =>
      dir === '/h/.memfit/run' ? [{ name: 'ballast-77-1.gguf', bytes: 4096 }] : [],
    listProcesses: async () => [
      { pid: 78, command: `/opt/homebrew/bin/vmtouch -l -m 1024G ${filler}` },
      { pid: 79, command: 'node unrelated.js' },
    ],
    kill: never,
    removeFile: never,
  });
  const plan = await dryRun(
    flags,
    { ...c, lockPath },
    {
      ...tools,
      orphans: (runDir) => findOrphans(runDir, sweep),
    },
  );
  expect(plan.orphans).toEqual([{ path: filler, bytes: 4096, pids: [78] }]);
  expect(plan.status).toBe('valid');
  const text = formatDryRun(plan);
  expect(text).toContain('Orphaned ballast (the run removes it): 1');
  expect(text).toContain(`- ${filler} 4096 bytes, PID 78`);
  expect(never).not.toHaveBeenCalled();
});

it('P0-35 AC3: accepts a model directory and refuses an empty one or a link cycle', async () => {
  const root = await mkdtemp(join(tmpdir(), 'memfit-plan-'));
  try {
    const model = join(root, 'model');
    await mkdir(model);
    const reasons = async () => (await dryRun({ ...flags, model }, c, tools)).reasons;
    expect(await reasons()).toEqual([`model unreadable: model directory is empty: ${model}`]);
    await writeFile(join(model, 'a.bin'), 'abc');
    expect(await reasons()).toEqual([]);
    const link = join(model, 'up');
    await symlink(model, link);
    expect(await reasons()).toEqual([
      `model unreadable: model directory has a link cycle: ${link}`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
