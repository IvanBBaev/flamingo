// Pre-flight checks of available memory and other engines, directly and through `--dry-run`.
import { describe, expect, it } from 'vitest';
import { validityReportSchema, type HostReport } from '@memfit/contracts';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { probeHost } from '@memfit/host-probe';
import { loadRecipe } from '@memfit/recipes';
import { fileURLToPath } from 'node:url';
import { dryRun } from '../../runner/dry-run.ts';
import { defaultCollaborators } from '../../runner/index.ts';
import { fakeBallastTools, vmStatText } from '../cache/fakes.ts';
import { checkPreflight } from './index.ts';

const MIB = 2 ** 20;
const GIB = 2 ** 30;
const HOST: HostReport = {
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
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};
const flags = {
  recipe: FAKE_ENGINE_RECIPE,
  model: fileURLToPath(import.meta.url),
  ctx: 2048,
  reps: 1,
  parity: false,
  out: 'results',
};

const preflight = (host: Partial<HostReport>, freeBytes = 8 * GIB) =>
  checkPreflight({
    flags,
    workload: 'sustained',
    cacheState: 'warm',
    host: { ...HOST, ...host },
    modelPath: '/m.gguf',
    freeBytes,
    loadAvg1: 0,
  });

/** The two facts as `probeHost` reads them from canned `vm_stat` and `ps` output. */
async function probed(vmStat: string, ps: string): Promise<Partial<HostReport>> {
  const { availableBytes, otherEngines } = await probeHost({
    tools: {
      run: (file) => {
        const stdout = file === '/usr/bin/vm_stat' ? vmStat : file === '/bin/ps' ? ps : null;
        return Promise.resolve(
          stdout === null
            ? { status: 'missing', stdout: '', detail: 'not found' }
            : { status: 'ok', stdout, detail: '' },
        );
      },
      canExecute: () => Promise.resolve(false),
      freeBytes: () => Promise.resolve(1),
    },
  });
  return { availableBytes, otherEngines };
}

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages active:                            300000.
Pages inactive:                          400000.
Pages speculative:                         1000.
Pages purgeable:                            500.
`;
const FREE_BYTES = 10000 * 16384;
const AVAILABLE_BYTES = 411500 * 16384;
const PS = `    1   20000 /sbin/launchd
  101 5242880 /opt/homebrew/bin/ollama
  102  204800 /opt/homebrew/bin/ollama
  103 8388608 /work/unlisted-program
`;

describe('available memory', () => {
  it('passes with many inactive pages where free RAM alone fails, and records both', async () => {
    const { availableBytes } = await probed(VM_STAT, PS);
    expect(preflight({}, FREE_BYTES).reasons).toEqual(['free RAM 156 MiB below 2048 MiB']);
    const report = preflight({ availableBytes }, FREE_BYTES);
    expect(report.status).toBe('valid');
    expect(report.preflight).toMatchObject({
      freeBytes: FREE_BYTES,
      availableBytes: AVAILABLE_BYTES,
    });
    expect(validityReportSchema.parse(report)).toEqual(report);
  });

  it('fails below the minimum', () => {
    expect(preflight({ availableBytes: 2 * GIB }).status).toBe('valid');
    expect(preflight({ availableBytes: 1000 * MIB }).reasons).toEqual([
      'available RAM 1000 MiB below 2048 MiB',
    ]);
  });

  it('falls back to free RAM when unreadable', () => {
    const report = preflight({ availableBytes: null }, GIB);
    expect(report.reasons).toEqual(['free RAM 1024 MiB below 2048 MiB']);
    expect(report.preflight.availableBytes).toBeNull();
  });
});

describe('other engines', () => {
  it('names a 5 GiB ollama and neither a 200 MiB one nor an unlisted program', async () => {
    const { otherEngines } = await probed(VM_STAT, PS);
    expect(preflight({ otherEngines }).reasons).toEqual([
      'another engine holds memory: ollama 5.0 GiB',
    ]);
  });

  it('rejects an unreadable list and accepts an empty or absent one', () => {
    expect(preflight({ otherEngines: null }).reasons).toEqual(['other engines unreadable']);
    expect(preflight({ otherEngines: [] }).status).toBe('valid');
    const older = preflight({});
    expect(older.status).toBe('valid');
    expect(older.preflight).not.toHaveProperty('availableBytes');
  });
});

it('--dry-run shows both checks', async () => {
  const never = () => {
    throw new Error('unexpected side effect');
  };
  const facts = await probed(VM_STAT.replace('400000', '1000'), PS);
  const plan = await dryRun(
    flags,
    {
      ...defaultCollaborators(),
      openEngine: never,
      cache: never,
      writeRecord: never,
      freeMemory: () => FREE_BYTES,
      loadAvg1: () => 0,
      probeHost: () => Promise.resolve({ ...HOST, ...facts }),
    },
    {
      loadRecipe,
      executable: () => Promise.resolve(true),
      probeVersion: () => Promise.resolve('1.0'),
      port: () => Promise.resolve(9001),
      records: () => Promise.resolve([]),
      orphans: () => Promise.resolve([]),
      ballast: () =>
        fakeBallastTools({
          run: (file) =>
            Promise.resolve({
              status: 'ok',
              detail: '',
              stdout: file.endsWith('vm_stat')
                ? vmStatText({ wired: 65536, anonymous: 65536 })
                : String(16 * GIB),
            }),
        }),
    },
  );
  expect(plan.status).toBe('INVALID');
  expect(plan.reasons).toEqual([
    'available RAM 195 MiB below 2048 MiB',
    'another engine holds memory: ollama 5.0 GiB',
  ]);
  expect(JSON.stringify(plan)).not.toContain('unlisted');
});
