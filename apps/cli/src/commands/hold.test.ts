import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BallastSweepError,
  defaultHoldCollaborators,
  type BallastTools,
  type HoldCollaborators,
} from '@memfit/bench';
import type { HostReport } from '@memfit/contracts';
import { EXIT, type CliIo } from '../command.ts';
import { createHoldCommand, HOLD_USAGE, parseHoldArgs, reportText } from './hold.ts';

const GIB = 2 ** 30;
const PAGE = 16_384;
/** Pages of 1 GiB. */
const GIB_PAGES = GIB / PAGE;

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
  tools: { footprint: true, vmtouch: null, llamaServer: '/fake/llama-server' },
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-cli-hold-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The command on a fake machine: no file but the lock, no process, no signal listener. */
function setup(overrides: Partial<HoldCollaborators> = {}) {
  const controller = new AbortController();
  const state = { running: false, alive: true, disposed: false };
  const io: CliIo & { out: string; err: string } = {
    out: '',
    err: '',
    stdout: (text) => void (io.out += text),
    stderr: (text) => void (io.err += text),
  };
  const ballastTools = (warn: (message: string) => void): BallastTools => ({
    ...defaultHoldCollaborators().ballastTools(warn),
    run: (file) =>
      Promise.resolve({
        status: 'ok',
        detail: '',
        stdout: file.endsWith('vm_stat')
          ? [
              `Mach Virtual Memory Statistics: (page size of ${PAGE} bytes)`,
              `Pages wired down: ${GIB_PAGES * (state.running ? 20 : 2)}.`,
              'Pages purgeable: 0.',
              `Anonymous pages: ${GIB_PAGES * 2}.`,
              'Pages occupied by compressor: 0.',
            ].join('\n')
          : 'total = 0.00M  used = 0.00M  free = 0.00M',
      }),
    runDir: join(dir, 'run'),
    mkdir: () => Promise.resolve(),
    writeFiller: () => Promise.resolve(),
    removeFile: () => Promise.resolve(),
    startLlama: () => {
      state.running = true;
      return Promise.resolve({
        pid: 900,
        stop: () => {
          state.running = false;
          return Promise.resolve();
        },
      });
    },
  });
  const command = createHoldCommand(
    () => ({
      probeHost: () => Promise.resolve(HOST),
      freeMemory: () => 20 * GIB,
      lockPath: join(dir, 'bench.lock'),
      sweepBallast: () => Promise.resolve({ removed: [], bytesFreed: 0, ended: [] }),
      timestamp: () => '2026-12-25T10:00:00.000Z',
      ballastTools,
      isAlive: () => state.alive,
      checkMs: 1,
      keepAwake: () => () => undefined,
      sampleMemory: () => Promise.resolve({ swapUsedBytes: 512 * 2 ** 20, pressure: 'normal' }),
      startCommand: () => {
        throw new Error('no command expected');
      },
      hasTerminal: () => false,
      commandGraceMs: 1,
      ...overrides,
    }),
    () => ({
      signal: controller.signal,
      onInterrupt: () => () => undefined,
      dispose: () => void (state.disposed = true),
    }),
  );
  return { command, controller, io, state };
}

describe('memfit hold', () => {
  it('parses its flags', () => {
    expect(parseHoldArgs(['--enforced', '8'])).toEqual({ enforcedGb: 8, wait: false });
    expect(parseHoldArgs(['--enforced=7.5', '--wait'])).toEqual({ enforcedGb: 7.5, wait: true });
    expect(parseHoldArgs(['--enforced', '8', '--', 'engine', '--wait', '--', '-h'])).toEqual({
      enforcedGb: 8,
      wait: false,
      command: ['engine', '--wait', '--', '-h'],
    });
  });

  it('AC1: says when to start the program and exits 0 on the interrupt', async () => {
    const { command, controller, io, state } = setup();
    const stdout = io.stdout;
    const heldIo: CliIo = {
      ...io,
      stdout: (text) => {
        stdout(text);
        if (text.startsWith('Cap held')) setTimeout(() => controller.abort(), 10);
      },
    };
    expect(await command.run(['--enforced', '8'], heldIo)).toBe(EXIT.ok);
    expect(io.out).toMatch(/^Cap held: 8\.00 GB free for your program \(ballast \d+\.\d+ GB of 24/);
    expect(io.out).toContain('Start the program now.');
    expect(io.out).toMatch(
      /Swap used: 0\.50 GB at the start, 0\.50 GB at the end\n.*: normal\n.*wired\nCap released\.\n$/,
    );
    expect(io.err).toBe('');
    expect(state).toMatchObject({ running: false, disposed: true });
    expect(await readdir(dir)).toEqual([]);
  });

  it('AC2: exits 1 with the reason when the cap cannot be enforced', async () => {
    const tools = { ...HOST.tools, llamaServer: null };
    const { command, io } = setup({ probeHost: () => Promise.resolve({ ...HOST, tools }) });
    expect(await command.run(['--enforced', '8'], io)).toBe(EXIT.failure);
    expect(io.err).toContain('neither llama-server nor vmtouch is installed');
    expect(io.out).toBe('');
    expect(await readdir(dir)).toEqual([]);
  });

  it('AC3: exits 1 and names the last good check when the ballast is lost', async () => {
    const { command, io } = setup({ isAlive: () => false });
    expect(await command.run(['--enforced', '8'], io)).toBe(EXIT.failure);
    expect(io.err).toContain('last seen in place at 2026-12-25T10:00:00.000Z');
    expect(io.out).not.toContain('Cap released');
  });

  it('AC4: exits 2 on a busy lock and on an orphan that cannot be ended', async () => {
    const orphan = setup({
      sweepBallast: () => Promise.reject(new BallastSweepError([77], ['ballast-1-1.gguf'])),
    });
    expect(await orphan.command.run(['--enforced', '8'], orphan.io)).toBe(EXIT.usage);
    expect(orphan.io.err).toContain('PID 77');

    const busy = setup();
    const holder = { pid: process.pid, startedAt: new Date().toISOString() };
    await writeFile(join(dir, 'bench.lock'), JSON.stringify(holder));
    expect(await busy.command.run(['--enforced', '8'], busy.io)).toBe(EXIT.usage);
    expect(busy.io.err).toContain('another bench is running');
  });

  it.each([
    [[]],
    [['--enforced', '0']],
    [['--enforced', 'x']],
    [['--nope']],
    [['8']],
    [['--enforced', '8', '--']],
    [['--', 'engine']],
  ])('AC4: exits 2 with the usage for %j', async (args) => {
    const { command, io } = setup();
    expect(await command.run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain(HOLD_USAGE);
    expect(io.out).toBe('');
  });

  it('exits 1 when it is interrupted before the cap is held', async () => {
    const { command, controller, io } = setup();
    controller.abort();
    expect(await command.run(['--enforced', '8'], io)).toBe(EXIT.failure);
    expect(io.err).toContain('interrupted before the cap was held');
  });

  it('P0-51 AC1: runs a command, leaves stdout to it and exits with its status', async () => {
    const started: (readonly string[])[] = [];
    const { command, io, state } = setup({
      startCommand: (argv) => {
        started.push(argv);
        return { ended: Promise.resolve(200), kill: () => undefined };
      },
    });
    expect(await command.run(['--enforced', '8', '--', 'engine', '--help'], io)).toBe(200);
    expect(started).toEqual([['engine', '--help']]);
    expect(io.out).toBe('');
    expect(io.err).toMatch(/^Cap held: 8\.00 GB.*\nStarting engine\.\nHeld for: /);
    expect(io.err).toMatch(/Cap released\.\n$/);
    expect(state).toMatchObject({ running: false, disposed: true });
    expect(await readdir(dir)).toEqual([]);
  });

  it('P0-51 AC2: exits 1 when the ballast is lost under a command', async () => {
    const killed: string[] = [];
    let end: (status: number) => void = () => undefined;
    const { command, io } = setup({
      isAlive: () => false,
      startCommand: () => ({
        ended: new Promise((resolve) => (end = resolve)),
        kill: (signal) => {
          killed.push(signal);
          end(0);
        },
      }),
    });
    expect(await command.run(['--enforced', '8', '--', 'engine'], io)).toBe(EXIT.failure);
    expect(killed).toEqual(['SIGTERM']);
    expect(io.err).toContain('Ballast: lost');
    expect(io.err).toContain('the ballast was lost: its process ended');
  });

  it('P0-51 AC4: reports a swap growth with a warning, and unknown values as unknown', () => {
    const report = {
      heldMs: 3_723_400,
      swapStartBytes: 512 * 2 ** 20,
      swapEndBytes: 768 * 2 ** 20,
      worstPressure: 'warn',
      ballast: 'wired',
    } as const;
    expect(reportText(report)).toBe(
      [
        'Held for: 1 h 2 min 3 s',
        'Swap used: 0.50 GB at the start, 0.75 GB at the end',
        'Worst memory pressure: warn',
        'Ballast: stayed wired',
        'Warning: swap grew by 256.00 MiB under the cap, so the program may not have fitted in it',
        '',
      ].join('\n'),
    );
    const unknown = reportText({ ...report, swapStartBytes: null, worstPressure: null });
    expect(unknown).toContain('Swap used: unknown at the start');
    expect(unknown).toContain('Worst memory pressure: unknown');
    expect(unknown).not.toContain('Warning');
  });

  it('prints its help', async () => {
    const { command, io } = setup();
    expect(await command.run(['--help'], io)).toBe(EXIT.ok);
    expect(io.out).toBe(HOLD_USAGE);
  });
});
