import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HostReport } from '@memfit/contracts';
import { BenchLockBusyError } from '../lock/index.ts';
import type { BallastTools } from '../phases/cache/ballast.ts';
import { GIB, MIB } from '../phases/cache/ballast-size.ts';
import { fakeBallastTools, vmStatText } from '../phases/cache/fakes.ts';
import { BallastSweepError } from '../phases/cache/sweep.ts';
import {
  holdBallast,
  HoldLostError,
  HoldRefusedError,
  type HeldCap,
  type HoldCollaborators,
} from './index.ts';

const PAGES = 1_000;
const BASELINE = 2 * PAGES * 16_384;
const MEM = GIB + BASELINE + 2 * MIB;
const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: MEM,
  wireLimitBytes: MEM,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 100 * GIB,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: '/fake/llama-server' },
};

let dir: string;
let lockPath: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-hold-'));
  lockPath = join(dir, 'bench.lock');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

type VmStat = 'ok' | 'dropped' | 'unreadable';

/** A fake machine; `log` notes whether the lock was held at each step. */
function machine(options: { host?: HostReport; swapGrows?: boolean; stopFails?: boolean } = {}) {
  const log: string[] = [];
  const state = { running: false, alive: true, vmStat: 'ok' as VmStat, checks: 0 };
  const controller = new AbortController();
  const note = (step: string): void => {
    log.push(`${step} (${existsSync(lockPath) ? 'locked' : 'unlocked'})`);
  };
  const ok = (stdout: string) => Promise.resolve({ status: 'ok' as const, stdout, detail: '' });
  const missing = () => Promise.resolve({ status: 'missing' as const, stdout: '', detail: '' });
  /** Runs before each check of a held ballast; the number counts from 1. */
  const hooks: { onCheck?: (check: number) => void } = {};
  let held: HeldCap | undefined;
  const tools: BallastTools = fakeBallastTools({
    run: (file, args) => {
      if (file === '/fake/vm_stat') {
        if (held !== undefined) hooks.onCheck?.((state.checks += 1));
        if (state.vmStat === 'unreadable') return missing();
        const wired = PAGES + (state.running && state.vmStat === 'ok' ? PAGES : 0);
        return ok(vmStatText({ wired, anonymous: PAGES }));
      }
      if (args[1] === 'vm.swapusage') {
        const used = state.running && options.swapGrows === true ? '64.00M' : '0.00M';
        return ok(`total = 128.00M  used = ${used}  free = 0.00M`);
      }
      return missing();
    },
    startLlama: () => {
      note('start');
      state.running = true;
      return Promise.resolve({
        pid: 900,
        stop: () => {
          note('stop');
          state.running = false;
          return options.stopFails === true
            ? Promise.reject(new Error('cannot stop'))
            : Promise.resolve();
        },
      });
    },
    removeFile: () => {
      note('remove');
      return Promise.resolve();
    },
  });
  let tick = 0;
  const collaborators: HoldCollaborators = {
    probeHost: () => Promise.resolve(options.host ?? HOST),
    freeMemory: () => 7 * GIB,
    lockPath,
    sweepBallast: () => {
      note('sweep');
      return Promise.resolve({ removed: [], bytesFreed: 0, ended: [] });
    },
    // One value per call: the first when the hold starts, then one per check.
    timestamp: () => `t${tick++}`,
    ballastTools: () => tools,
    isAlive: (pid) => pid === 900 && state.alive,
    checkMs: 1,
  };
  const hold = (overrides: Partial<HoldCollaborators> = {}) =>
    holdBallast(
      {
        enforcedGb: 1,
        signal: controller.signal,
        onHeld: (cap) => {
          note('held');
          held = cap;
        },
        warn: () => undefined,
      },
      { ...collaborators, ...overrides },
    );
  return { log, state, hooks, controller, hold, held: () => held };
}

describe('holdBallast', () => {
  it('AC1: keeps the ballast under the lock until the signal, then frees the lock last', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check === 3) m.controller.abort();
    };
    expect(await m.hold()).toBe('released');
    expect(m.held()).toMatchObject({ host: HOST, capBytes: GIB });
    expect(m.held()?.ballastBytes).toBeGreaterThan(0);
    expect(m.log).toEqual([
      'sweep (locked)',
      'start (locked)',
      'held (locked)',
      'stop (locked)',
      'remove (locked)',
    ]);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('reports a failed release after the interrupt instead of a clean end', async () => {
    const m = machine({ stopFails: true });
    m.hooks.onCheck = () => m.controller.abort();
    await expect(m.hold()).rejects.toThrow('cannot stop');
    expect(existsSync(lockPath)).toBe(false);
  });

  it.each([
    [
      'not enforced',
      { host: { ...HOST, tools: { ...HOST.tools, llamaServer: null } } },
      /not enforced/,
      false,
    ],
    ['not verified as wired', { swapGrows: true }, /not verified as wired/, true],
    [
      'nothing to hold',
      { host: { ...HOST, memBytes: GIB + BASELINE } },
      /no more than 1 GB is free already/,
      false,
    ],
  ])('AC2: refuses when the cap is %s', async (_name, options, reason, started) => {
    const m = machine(options);
    const error = await m.hold().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HoldRefusedError);
    expect((error as Error).message).toMatch(reason);
    expect(m.held()).toBeUndefined();
    expect(m.log).toEqual(
      started
        ? ['sweep (locked)', 'start (locked)', 'stop (locked)', 'remove (locked)']
        : ['sweep (locked)'],
    );
    expect(existsSync(lockPath)).toBe(false);
  });

  it.each([
    ['its process ends', 't2', (s: { alive: boolean }) => (s.alive = false), /its process ended/],
    [
      'wired memory drops',
      't2',
      (s: { vmStat: VmStat }) => (s.vmStat = 'dropped'),
      /wired memory dropped/,
    ],
    [
      'vm_stat stays unreadable',
      't2',
      (s: { vmStat: VmStat }) => (s.vmStat = 'unreadable'),
      /unreadable 3 times/,
    ],
  ])('AC3: names the last good check when %s', async (name, lastGoodAt, lose, reason) => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      // Checks 1 and 2 pass. A dead process is noticed at the next check's own look.
      if (check === (name === 'its process ends' ? 2 : 3)) lose(m.state);
    };
    const error = await m.hold().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HoldLostError);
    expect((error as HoldLostError).lastGoodAt).toBe(lastGoodAt);
    expect((error as Error).message).toMatch(reason);
    expect((error as Error).message).toContain(`last seen in place at ${lastGoodAt}`);
    expect(m.log.slice(-2)).toEqual(['stop (locked)', 'remove (locked)']);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('goes on after a vm_stat reading that fails once', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      m.state.vmStat = check % 3 === 0 ? 'ok' : 'unreadable';
      if (check === 9) m.controller.abort();
    };
    expect(await m.hold()).toBe('released');
  });

  it('AC4: leaves a busy lock alone and passes a failed sweep on', async () => {
    const m = machine();
    // Our own PID counts as a live holder.
    const holder = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
    await writeFile(lockPath, holder);
    await expect(m.hold()).rejects.toBeInstanceOf(BenchLockBusyError);
    expect(m.log).toEqual([]);
    expect(existsSync(lockPath)).toBe(true);
    await rm(lockPath);

    const failed = new BallastSweepError([77], ['/run/ballast-1-1.gguf']);
    await expect(m.hold({ sweepBallast: () => Promise.reject(failed) })).rejects.toBe(failed);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('is interrupted, not released, when the signal comes before the cap is held', async () => {
    const m = machine();
    const probeHost = () => {
      m.controller.abort(new Error('interrupted by SIGINT'));
      return Promise.resolve(HOST);
    };
    expect(await m.hold({ probeHost })).toBe('interrupted');
    expect(m.log).toEqual(['sweep (locked)']);
    expect(existsSync(lockPath)).toBe(false);
  });
});
