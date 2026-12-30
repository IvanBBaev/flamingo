// `--enforced` through the whole runner with the FakeEngine and fake ballast tools: the cache
// phase alone decides whether the record of a run is INVALID. No memory is allocated or wired.
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { benchRecordSchema, type EnforcementReport } from '@memfit/contracts';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import type { RunCommand } from '@memfit/footprint';
import { matrixFakes } from '../../runner/fixtures/matrix.ts';
import { runBench, type BenchCollaborators } from '../../runner/index.ts';
import type { BenchFlags } from '../../runner/types.ts';
import { GIB, MIB } from './ballast-size.ts';
import type { BallastTools } from './ballast.ts';
import { fakeBallastTools, vmStatText } from './fakes.ts';
import { createCachePhase } from './index.ts';

// These tests run whole benches against FakeEngine and name their own limit. On a host whose
// load is above its core count those limits are six times wider, as in the runner tests; on a
// quiet host they are unchanged.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const PAGE = 16_384;
const BASELINE = 2_000 * PAGE;
/** Leaves room for a ballast of 2 MiB under a cap of 1 GiB. */
const MEM = GIB + BASELINE + 2 * MIB;

let out = '';
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-enforcement-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

const ok = (stdout: string) => Promise.resolve({ status: 'ok' as const, stdout, detail: '' });

/** Ballast tools on a readable system; `vmtouch -l` wires the filler when `wires` is set. */
function ballastTools(wires: boolean, log: string[], memBytes = MEM): BallastTools {
  let wired = false;
  const run: RunCommand = (file, args) => {
    if (file === '/fake/vm_stat')
      return ok(vmStatText({ wired: 1_000 + (wired ? 1_000 : 0), anonymous: 1_000 }));
    if (args.includes('vm.swapusage'))
      return ok('total = 0.00M  used = 0.00M  free = 0.00M  (encrypted)');
    return ok(String(memBytes));
  };
  return fakeBallastTools({
    run,
    ...(wires
      ? {
          startVmtouchLock: () => {
            wired = true;
            log.push('start');
            return Promise.resolve({
              pid: 901,
              stop: () => {
                wired = false;
                log.push('stop');
                return Promise.resolve();
              },
            });
          },
        }
      : {}),
  });
}

/** Collaborators of an otherwise valid run, with the real cache phase over fake tools. */
async function collaborators(
  tools: () => BallastTools,
  memBytes: number,
): Promise<BenchCollaborators> {
  const c = matrixFakes(out);
  const host = await c.probeHost();
  return {
    ...c,
    probeHost: () =>
      Promise.resolve({
        ...host,
        memBytes,
        tools: { ...host.tools, vmtouch: '/fake/vmtouch' },
      }),
    cache: createCachePhase({ run: () => ok('Resident Pages: 0/100  0/1M  0%'), ballast: tools }),
  };
}

const flags = (extra: Partial<BenchFlags>): BenchFlags => ({
  recipe: FAKE_ENGINE_RECIPE,
  model: FAKE_ENGINE_RECIPE,
  ctx: 4096,
  reps: 1,
  parity: false,
  out,
  workloads: ['sustained'],
  ...extra,
});

async function bench(extra: Partial<BenchFlags>, tools: () => BallastTools, memBytes = MEM) {
  const run = await runBench(
    { flags: flags(extra), command: ['memfit', 'bench'] },
    await collaborators(tools, memBytes),
  );
  expect(run.records.length).toBeGreaterThan(0);
  for (const record of run.records) benchRecordSchema.parse(record);
  return run.records;
}

describe('--enforced through the runner', () => {
  it(
    'writes only INVALID, unenforced records when the ballast tools fail',
    async () => {
      const records = await bench({ enforcedGb: 1 }, () => ballastTools(false, []));
      const why = 'the ballast could not be wired (vmtouch -l: vmtouch is not available)';
      // `memfit bench` exits with 4 (no valid measurement) when no record of the run is VALID.
      for (const record of records) {
        expect(record.validity).toMatchObject({
          status: 'INVALID',
          reasons: [`enforcement: 1 GB requested, not applied: ${why}`],
        });
        expect(record.labels).toContain('unenforced');
        expect(record.labels).not.toContain('enforced');
        expect(record.enforcement).toMatchObject({
          mode: 'unenforced',
          requestedBytes: GIB,
          reason: why,
        });
      }
    },
    within(30_000),
  );

  it(
    'records the details of a verified ballast in every cold trial',
    async () => {
      const log: string[] = [];
      const records = await bench({ enforcedGb: 1, cache: 'cold', reps: 2 }, () =>
        ballastTools(true, log),
      );
      const enforcement: EnforcementReport = {
        mode: 'enforced',
        capBytes: GIB,
        ballastBytes: expect.any(Number) as number,
        wiredVerified: true,
        baselineBytes: BASELINE,
        starter: 'vmtouch -l',
        userWireLimitBytes: MEM,
      };
      for (const record of records) {
        expect(record.validity.reasons).toEqual([]);
        expect(record.validity.status).toBe('valid');
        expect(record.enforcement).toEqual(enforcement);
        const trials = record.timing?.coldTrials ?? [];
        expect(trials.length).toBeGreaterThanOrEqual(2);
        for (const trial of trials) expect(trial.enforcement).toEqual(enforcement);
      }
      expect(log.filter((l) => l === 'stop')).toHaveLength(log.filter((l) => l === 'start').length);
    },
    within(30_000),
  );

  it(
    'leaves a run without --enforced as it was',
    async () => {
      const records = await bench({}, () => {
        throw new Error('no ballast tools without --enforced');
      });
      for (const record of records) {
        expect(record.validity.reasons).toEqual([]);
        expect(record.enforcement).toEqual({ mode: 'unenforced', freeBytes: 8 * GIB });
      }
    },
    within(30_000),
  );

  it(
    'P0-70 AC3: a verified 16 GB cap on a larger Mac is labelled simulated-16GB, a 1 GB cap is not',
    async () => {
      // Room for the same small filler above the cap; the fake tools wire nothing.
      const larger = 16 * GIB + BASELINE + 2 * MIB;
      const at16 = await bench({ enforcedGb: 16 }, () => ballastTools(true, [], larger), larger);
      for (const record of at16) {
        expect(record.enforcement).toMatchObject({ capBytes: 16 * GIB, wiredVerified: true });
        expect(record.labels).toEqual(expect.arrayContaining(['enforced', 'simulated-16GB']));
      }
      const at1 = await bench({ enforcedGb: 1 }, () => ballastTools(true, []));
      for (const record of at1) {
        expect(record.labels).toContain('enforced');
        expect(record.labels).not.toContain('simulated-16GB');
      }
    },
    within(60_000),
  );
});
