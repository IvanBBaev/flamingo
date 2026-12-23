// Fakes of the cache phase's tools, for tests: no tool runs, no file is written, no signal
// listener is attached to the real process.
import type { RunCommand } from '@memfit/footprint';
import type { BallastTools } from './ballast.ts';
import type { FillerShape } from './gguf-filler.ts';
import { createBallastRegistry, type SignalHost } from './registry.ts';
import type { SweepTools } from './sweep.ts';

/** A `RunCommand` for which no tool is installed. */
export const refusingRun: RunCommand = (file) =>
  Promise.resolve({ status: 'missing', stdout: '', detail: `${file}: not available` });

/** A signal host that never delivers a signal and ignores `kill`. */
export const quietHost: SignalHost = {
  pid: 0,
  on: () => undefined,
  off: () => undefined,
  listenerCount: () => 0,
  kill: () => undefined,
};

/** A filler shape whose minimal model is a few KiB, for tests. */
export const TINY_FILLER_SHAPE: FillerShape = {
  embedding: 32,
  heads: 4,
  kvHeads: 1,
  maxFeedForward: 64,
  contextLength: 256,
};

/** Page counts of a fake `vm_stat` output. */
export type VmStatPages = {
  readonly pageSize?: number;
  readonly wired: number;
  readonly anonymous: number;
  readonly compressor?: number;
  readonly purgeable?: number;
};

/** `vm_stat` output in the macOS format with the given page counts. */
export function vmStatText(pages: VmStatPages): string {
  return [
    `Mach Virtual Memory Statistics: (page size of ${pages.pageSize ?? 16_384} bytes)`,
    'Pages free:                               10000.',
    'Pages active:                            200000.',
    'Pages inactive:                          190000.',
    'Pages speculative:                         3000.',
    'Pages throttled:                              0.',
    `Pages wired down:                        ${pages.wired}.`,
    `Pages purgeable:                         ${pages.purgeable ?? 0}.`,
    '"Translation faults":                 123456789.',
    'Pages copy-on-write:                    1234567.',
    'Pages zero filled:                    987654321.',
    'Pages reactivated:                      1234567.',
    'Pages purged:                            123456.',
    'File-backed pages:                       150000.',
    `Anonymous pages:                         ${pages.anonymous}.`,
    'Pages stored in compressor:              300000.',
    `Pages occupied by compressor:            ${pages.compressor ?? 0}.`,
    'Decompressions:                         1234567.',
    'Compressions:                           2345678.',
    'Pageins:                                3456789.',
    'Pageouts:                                 12345.',
    'Swapins:                                      0.',
    'Swapouts:                                     0.',
    '',
  ].join('\n');
}

/**
 * Ballast tools where every external effect is a no-op or a refusal: `vm_stat` is unreadable
 * (so a ballast is never placed) unless `run` is overridden.
 */
export function fakeBallastTools(overrides: Partial<BallastTools> = {}): BallastTools {
  return {
    run: refusingRun,
    vmStatPath: '/fake/vm_stat',
    sysctlPath: '/fake/sysctl',
    runDir: '/fake/run',
    mkdir: () => Promise.resolve(),
    writeFiller: () => Promise.resolve(),
    removeFile: () => Promise.resolve(),
    startLlama: () => Promise.reject(new Error('llama-server is not available')),
    startVmtouchLock: () => Promise.reject(new Error('vmtouch is not available')),
    sleep: () => Promise.resolve(),
    now: () => 0,
    warn: () => undefined,
    registry: createBallastRegistry({ host: quietHost }),
    shape: TINY_FILLER_SHAPE,
    pid: 1,
    pollMs: 1,
    wireTimeoutMs: 0,
    ...overrides,
  };
}

/** Sweep tools with no file, no process and no effect, unless overridden. */
export function fakeSweepTools(overrides: Partial<SweepTools> = {}): SweepTools {
  return {
    listFiles: () => Promise.resolve([]),
    listProcesses: () => Promise.resolve([]),
    kill: () => undefined,
    removeFile: () => Promise.resolve(),
    sleep: () => Promise.resolve(),
    now: () => 0,
    warn: () => undefined,
    ownPid: 4242,
    graceMs: 0,
    killWaitMs: 0,
    pollMs: 1,
    ...overrides,
  };
}
