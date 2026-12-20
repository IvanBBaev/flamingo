import { DEFAULT_FILLER_SHAPE } from '../phases/cache/gguf-filler.ts';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { loadRecipe } from '@memfit/recipes';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import type { HostReport } from '@memfit/contracts';
import { fakeBallastTools, vmStatText } from '../phases/cache/fakes.ts';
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
