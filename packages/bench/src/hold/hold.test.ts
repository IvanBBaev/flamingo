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
  type HoldMemory,
  type HoldReport,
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
function machine(
  options: {
    host?: HostReport;
    swapGrows?: boolean;
    stopFails?: boolean;
    memory?: readonly HoldMemory[];
  } = {},
) {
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
  let report: HoldReport | undefined;
  let samples = 0;
  /** The fake command: ends on `finish`, on SIGKILL and, unless it is stubborn, on SIGTERM. */
  const command = {
    stubborn: false,
    signals: [] as NodeJS.Signals[],
    finish: (_status: number): void => undefined,
    interrupt: (_name: NodeJS.Signals): void => undefined,
  };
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
    keepAwake: () => {
      note('awake');
      return () => note('sleep allowed');
    },
    sampleMemory: () => {
      const list = options.memory ?? [{ swapUsedBytes: 0, pressure: 'normal' }];
      return Promise.resolve(list[Math.min(samples++, list.length - 1)] as HoldMemory);
    },
    startCommand: (argv) => {
      note(`run ${argv.join(' ')}`);
      const ended = new Promise<number>((resolve) => {
        command.finish = (status) => {
          note(`end ${status}`);
          resolve(status);
        };
      });
      const kill = (signal: NodeJS.Signals): void => {
        command.signals.push(signal);
        if (signal === 'SIGKILL') command.finish(137);
        else if (signal === 'SIGTERM' && !command.stubborn) command.finish(143);
      };
      return { ended, kill };
    },
    hasTerminal: () => false,
    commandGraceMs: 5,
  };
  const hold = (overrides: Partial<HoldCollaborators> = {}, argv?: readonly string[]) =>
    holdBallast(
      {
        ...(argv === undefined
          ? {}
          : {
              command: {
                argv,
                onInterrupt: (listener) => {
                  command.interrupt = listener;
                  return () => note('forwarding ended');
                },
              },
            }),
        onReleased: (seen) => {
          note('report');
          report = seen;
        },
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
  return { log, state, hooks, controller, command, hold, held: () => held, report: () => report };
}

describe('holdBallast', () => {
  it('AC1: keeps the ballast under the lock until the signal, then frees the lock last', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check === 3) m.controller.abort();
    };
    expect(await m.hold()).toEqual({ outcome: 'released' });
    expect(m.held()).toMatchObject({ host: HOST, capBytes: GIB });
    expect(m.held()?.ballastBytes).toBeGreaterThan(0);
    expect(m.log).toEqual([
      'sweep (locked)',
      'awake (locked)',
      'start (locked)',
      'held (locked)',
      'stop (locked)',
      'remove (locked)',
      'report (locked)',
      'sleep allowed (locked)',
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
      /not enforced.*: neither llama-server nor vmtouch is installed/,
      false,
    ],
    ['not verified', { swapGrows: true }, /not verified.*swap grew/, true],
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
        ? [
            'sweep (locked)',
            'awake (locked)',
            'start (locked)',
            'stop (locked)',
            'remove (locked)',
            'sleep allowed (locked)',
          ]
        : ['sweep (locked)', 'awake (locked)', 'sleep allowed (locked)'],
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
    expect(m.log.slice(-4)).toEqual([
      'stop (locked)',
      'remove (locked)',
      'report (locked)',
      'sleep allowed (locked)',
    ]);
    expect(m.report()?.ballast).toBe('lost');
    expect(existsSync(lockPath)).toBe(false);
  });

  it('goes on after a vm_stat reading that fails once', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      m.state.vmStat = check % 3 === 0 ? 'ok' : 'unreadable';
      if (check === 9) m.controller.abort();
    };
    expect(await m.hold()).toEqual({ outcome: 'released' });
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
    expect(await m.hold({ probeHost })).toEqual({ outcome: 'interrupted' });
    expect(m.log).toEqual(['sweep (locked)', 'awake (locked)', 'sleep allowed (locked)']);
    expect(existsSync(lockPath)).toBe(false);
  });
});

describe('a command under the cap', () => {
  const ARGV = ['engine', '--name', 'a b; $HOME'];

  it('AC1: passes its status on and releases the ballast after it and before the lock', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check === 2) m.command.finish(7);
    };
    expect(await m.hold({}, ARGV)).toEqual({ outcome: 'released', status: 7 });
    expect(m.log).toEqual([
      'sweep (locked)',
      'awake (locked)',
      'start (locked)',
      'held (locked)',
      'run engine --name a b; $HOME (locked)',
      'end 7 (locked)',
      'forwarding ended (locked)',
      'stop (locked)',
      'remove (locked)',
      'report (locked)',
      'sleep allowed (locked)',
    ]);
    expect(m.command.signals).toEqual([]);
    expect(existsSync(lockPath)).toBe(false);
  });

  it('passes every interrupt on and holds the cap until the command has ended', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check === 1) {
        m.controller.abort(new Error('interrupted by SIGINT'));
        m.command.interrupt('SIGINT');
      }
      if (check === 3) m.command.interrupt('SIGHUP');
      if (check === 5) m.command.finish(0);
      expect(m.state.running).toBe(true);
    };
    expect(await m.hold({}, ARGV)).toEqual({ outcome: 'released', status: 0 });
    expect(m.command.signals).toEqual(['SIGINT', 'SIGHUP']);
  });

  it('leaves a Ctrl-C to the terminal, which already sent it to the command', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check !== 1) return;
      m.command.interrupt('SIGINT');
      m.command.interrupt('SIGTERM');
    };
    expect(await m.hold({ hasTerminal: () => true }, ARGV)).toEqual({
      outcome: 'released',
      status: 143,
    });
    expect(m.command.signals).toEqual(['SIGTERM']);
  });

  it.each([
    [false, ['SIGTERM']],
    [true, ['SIGTERM', 'SIGKILL']],
  ])('AC2: a lost ballast ends the command (stubborn: %s)', async (stubborn, signals) => {
    const m = machine();
    m.command.stubborn = stubborn;
    m.hooks.onCheck = (check) => {
      if (check === 2) m.state.vmStat = 'dropped';
    };
    await expect(m.hold({}, ARGV)).rejects.toBeInstanceOf(HoldLostError);
    expect(m.command.signals).toEqual(signals);
    expect(m.log.indexOf(`end ${stubborn ? 137 : 143} (locked)`)).toBeLessThan(
      m.log.indexOf('stop (locked)'),
    );
    expect(m.report()?.ballast).toBe('lost');
    expect(existsSync(lockPath)).toBe(false);
  });

  it('AC2: finds a ballast that was lost just before the command ended', async () => {
    const m = machine();
    m.hooks.onCheck = (check) => {
      if (check !== 1) return;
      m.state.alive = false;
      m.command.finish(0);
    };
    await expect(m.hold({}, ARGV)).rejects.toThrow('its process ended');
  });

  it('does not start the command when the cap is refused or an interrupt came first', async () => {
    const refused = machine({ swapGrows: true });
    await expect(refused.hold({}, ARGV)).rejects.toBeInstanceOf(HoldRefusedError);
    expect(refused.log.join()).not.toContain('run engine');

    const early = machine();
    const sampleMemory = () => {
      early.controller.abort();
      return Promise.resolve<HoldMemory>({ swapUsedBytes: 0, pressure: 'normal' });
    };
    expect(await early.hold({ sampleMemory }, ARGV)).toEqual({ outcome: 'interrupted' });
    expect(early.log.join()).not.toContain('run engine');
    expect(early.state.running).toBe(false);
  });
});

describe('the report of a hold', () => {
  it('AC4: has the swap at both ends and the worst pressure in between', async () => {
    const m = machine({
      memory: [
        { swapUsedBytes: 512 * MIB, pressure: 'normal' },
        { swapUsedBytes: 900 * MIB, pressure: 'critical' },
        { swapUsedBytes: 768 * MIB, pressure: 'warn' },
      ],
    });
    m.hooks.onCheck = (check) => {
      if (check === 3) m.controller.abort();
    };
    await m.hold();
    expect(m.report()).toEqual({
      heldMs: 0,
      swapStartBytes: 512 * MIB,
      swapEndBytes: 768 * MIB,
      worstPressure: 'critical',
      ballast: 'wired',
    });
  });

  it('says unknown and unconfirmed instead of guessing', async () => {
    const m = machine();
    m.hooks.onCheck = () => {
      m.state.vmStat = 'unreadable';
      m.controller.abort();
    };
    await m.hold({ sampleMemory: () => Promise.reject(new Error('no sysctl')) });
    expect(m.report()).toMatchObject({
      swapStartBytes: null,
      swapEndBytes: null,
      worstPressure: null,
      ballast: 'unconfirmed',
    });
  });
});
