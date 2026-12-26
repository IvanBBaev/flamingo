import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { RunCommand } from '@memfit/footprint';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { clockReader, parseAwakeMs, preventSleep, sleepReason, type ClockPair } from './awake.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import {
  defaultCollaborators,
  liveCollaborators,
  runBench,
  type BenchCollaborators,
} from './index.ts';

let out = '';
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-awake-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

const SLEPT = 'system slept during the run';
const at = (wallMs: number, awakeMs: number | null): ClockPair => ({ wallMs, awakeMs });

/** Clocks that give one pair per read. */
function clockPairs(...pairs: ClockPair[]): BenchCollaborators['clocks'] {
  return () => Promise.resolve(pairs.shift() ?? at(0, null));
}

const run = (overrides: Partial<BenchCollaborators>) =>
  runBench(
    {
      flags: {
        recipe: FAKE_ENGINE_RECIPE,
        model: FAKE_ENGINE_RECIPE,
        ctx: 4096,
        reps: 1,
        parity: false,
        out,
        workloads: ['sustained'],
      },
      command: ['memfit', 'bench'],
    },
    { ...matrixFakes(out), ...overrides },
  );

it('compares the clocks with a tolerance of 5 s and needs both of them', () => {
  expect(sleepReason(at(0, 0), at(65_001, 60_000))).toBe(SLEPT);
  expect(sleepReason(at(0, 0), at(65_000, 60_000))).toBeUndefined();
  expect(sleepReason(at(100_000, 0), at(0, 60_000))).toBeUndefined();
  expect(sleepReason(at(0, null), at(65_001, 60_000))).toBeUndefined();
  expect(sleepReason(at(0, 0), at(65_001, null))).toBeUndefined();
});

it('reads the awake clock from sysctl', async () => {
  expect(parseAwakeMs('5000000 48000000\n24000000\n')).toBe(2000);
  expect(parseAwakeMs('5000000\n24000000\n')).toBeNull();
  expect(parseAwakeMs('5000000 48000000\n0\n')).toBeNull();
  const refused: RunCommand = () => Promise.resolve({ status: 'missing', stdout: '', detail: '' });
  if (process.platform === 'darwin') expect((await clockReader(refused)()).awakeMs).toBeNull();
  expect((await clockReader()()).awakeMs).toBeGreaterThan(0);
});

it('AC2: a clock pair that jumps gives the sleep reason, one that does not gives none', async () => {
  const slept = await run({ clocks: clockPairs(at(0, 0), at(70_000, 60_000)) });
  expect(slept.records[0]?.validity).toMatchObject({ status: 'INVALID', reasons: [SLEPT] });
  const awake = await run({ clocks: clockPairs(at(0, 0), at(60_100, 60_000)) });
  expect(awake.records[0]?.validity).toMatchObject({ status: 'valid', reasons: [] });
}, 60_000);

it('AC2: a single run holds the keep-awake helper until it ends, also when it fails', async () => {
  const log: string[] = [];
  const keepAwake = () => {
    log.push('start');
    return () => void log.push('stop');
  };
  const { openEngine } = matrixFakes(out);
  await run({
    keepAwake,
    openEngine: (recipe) => {
      log.push('open');
      return openEngine(recipe);
    },
  });
  expect(log).toEqual(['start', 'open', 'stop']);
  log.length = 0;
  await expect(
    run({ keepAwake, openEngine: () => Promise.reject(new Error('no recipe')) }),
  ).rejects.toThrow('no recipe');
  expect(log).toEqual(['start', 'stop']);
}, 60_000);

it('only the collaborators of the CLI bring the real helper', () => {
  expect(liveCollaborators().keepAwake).toBe(preventSleep);
  expect(defaultCollaborators().keepAwake).toBeUndefined();
});
