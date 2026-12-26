import { describe, expect, it } from 'vitest';
import type { HostReport } from '@memfit/contracts';
import type { RunCommand } from '@memfit/footprint';
import type { BenchFlags } from '../../runner/types.ts';
import { GIB, MIB } from './ballast-size.ts';
import { fakeBallastTools, refusingRun, vmStatText } from './fakes.ts';
import { createCachePhase, type CacheContext } from './index.ts';

const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: GIB + 2_000 * 16_384 + 2 * MIB,
  wireLimitBytes: 18 * GIB,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 100 * GIB,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};

const FLAGS: BenchFlags = {
  recipe: '/recipes/fake.json',
  model: '/models/m.gguf',
  ctx: 4096,
  reps: 1,
  parity: false,
  out: '/out',
};

function context(extra: Partial<CacheContext> = {}): CacheContext {
  return {
    flags: FLAGS,
    workload: 'decode-8k',
    cacheState: 'cold',
    host: HOST,
    modelPath: '/models/m.gguf',
    freeBytes: 7 * GIB,
    ...extra,
  };
}

/** A system where `vmtouch -l` wires the filler; logs every stop and removal. */
function wiringTools(log: string[]) {
  let wired = false;
  const run: RunCommand = (file) =>
    Promise.resolve(
      file === '/fake/vm_stat'
        ? {
            status: 'ok',
            stdout: vmStatText({ wired: 1_000 + (wired ? 1_000 : 0), anonymous: 1_000 }),
            detail: '',
          }
        : { status: 'missing', stdout: '', detail: file },
    );
  return fakeBallastTools({
    run,
    vmStatPath: '/fake/vm_stat',
    startVmtouchLock: () => {
      wired = true;
      return Promise.resolve({
        pid: 901,
        stop: () => {
          wired = false;
          log.push('stop');
          return Promise.resolve();
        },
      });
    },
    removeFile: () => {
      log.push('remove');
      return Promise.resolve();
    },
  });
}

describe('cache phase', () => {
  it('without vmtouch and --enforced runs no tool and builds no ballast', async () => {
    const calls: string[] = [];
    const phase = createCachePhase({
      run: (file, args) => {
        calls.push(file);
        return refusingRun(file, args);
      },
      ballast: () => {
        calls.push('ballast');
        return fakeBallastTools();
      },
    });
    const outcome = await phase(context());
    expect(outcome).toEqual({
      status: 'done',
      report: {
        cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
        enforcement: { mode: 'unenforced', freeBytes: 7 * GIB },
        reasons: [expect.stringMatching(/^cache: cold requested, residency cannot be verified/)],
      },
    });
    expect(calls).toEqual([]);
  });

  it('places the ballast before the cache state and hands its release to the runner', async () => {
    const log: string[] = [];
    const tools = wiringTools(log);
    const phase = createCachePhase({ run: refusingRun, ballast: () => tools });
    const host = { ...HOST, tools: { ...HOST.tools, vmtouch: '/fake/vmtouch' } };
    const outcome = await phase(
      context({ cacheState: 'warm', host, flags: { ...FLAGS, enforcedGb: 1 } }),
    );
    if (outcome.status !== 'done') throw new Error('not run');
    expect(outcome.report.enforcement).toMatchObject({ mode: 'enforced', capBytes: GIB });
    expect(outcome.report.cache).toEqual({
      state: 'warm',
      residencyBeforePct: null,
      method: 'none',
    });
    expect(log).toEqual([]);
    await outcome.report.release?.();
    expect(log).toEqual(['stop', 'remove']);
    expect(tools.registry.size).toBe(0);
  });

  it('releases the ballast when preparing the cache state throws', async () => {
    const log: string[] = [];
    const tools = wiringTools(log);
    const phase = createCachePhase({
      run: () => Promise.reject(new Error('vmtouch exploded')),
      ballast: () => tools,
    });
    const host = { ...HOST, tools: { ...HOST.tools, vmtouch: '/fake/vmtouch' } };
    await expect(phase(context({ host, flags: { ...FLAGS, enforcedGb: 1 } }))).rejects.toThrow(
      'vmtouch exploded',
    );
    expect(log).toEqual(['stop', 'remove']);
    expect(tools.registry.size).toBe(0);
  });

  it('an unenforced fallback is reported, with a warning and a reason', async () => {
    const warnings: string[] = [];
    const phase = createCachePhase({
      run: refusingRun,
      ballast: () => fakeBallastTools({ warn: (message) => warnings.push(message) }),
    });
    const outcome = await phase(
      context({ cacheState: 'warm', flags: { ...FLAGS, enforcedGb: 1 } }),
    );
    expect(outcome).toEqual({
      status: 'done',
      report: {
        cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
        enforcement: {
          mode: 'unenforced',
          freeBytes: 7 * GIB,
          requestedBytes: GIB,
          reason: 'vm_stat is unreadable, so the baseline is unknown',
        },
        reasons: [
          'enforcement: 1 GB requested, not applied: ' +
            'vm_stat is unreadable, so the baseline is unknown',
        ],
      },
    });
    expect(warnings).toHaveLength(1);
  });
});
