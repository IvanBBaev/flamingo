import { join } from 'node:path';
import type { HostReport } from '@memfit/contracts';
import { fileURLToPath } from 'node:url';
import { seriesSampler } from '../../sampling/index.ts';
import { defaultCollaborators, openRecipeEngine, type BenchCollaborators } from '../index.ts';
import { matrixSchema } from '../matrix.ts';

const FAKE_ENGINE_RECIPE = fileURLToPath(
  new URL('../../../../engine-fake/recipes/fake-engine.json', import.meta.url),
);
export const testMatrix = (out: string) =>
  matrixSchema.parse({
    out,
    cells: [2048, 3072, 4096].map((ctx) => ({
      recipe: FAKE_ENGINE_RECIPE,
      model: FAKE_ENGINE_RECIPE,
      ctx,
      reps: 1,
      workloads: ['sustained'],
    })),
  });

const host: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: 24 * 2 ** 30,
  wireLimitBytes: 18 * 2 ** 30,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 200 * 2 ** 30,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};

export function matrixFakes(out: string): BenchCollaborators {
  let tick = 0;
  return {
    ...defaultCollaborators(),
    lockPath: join(out, 'bench.lock'),
    probeHost: async () => host,
    probeThermal: async () => 'nominal',
    freeMemory: () => 8 * 2 ** 30,
    loadAvg1: () => 0,
    jetsamReason: async () => null,
    now: () => ++tick,
    openEngine: (recipe) =>
      openRecipeEngine(recipe, { cwd: join(FAKE_ENGINE_RECIPE, '../../../..') }),
    cache: async (context) => ({
      status: 'done',
      report: {
        cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
        enforcement: { mode: 'unenforced', freeBytes: context.freeBytes },
      },
    }),
    sampler: seriesSampler({
      source: 'footprint',
      residency: 'vmtouch',
      hz: 10,
      peakCp6Bytes: 1024,
      samples: [
        {
          tMs: 0,
          footprintBytes: 1024,
          modelResidentBytes: 0,
          swapUsedBytes: 0,
          compressedBytes: 0,
          pressure: 'normal',
        },
      ],
    }),
  };
}
