// Test fixture (AC5 of P0-37, AC1 to AC3 of P0-51): holds a tiny ballast with the real hold loop,
// lock, sweep, signal registry and filler file, and a real child process (the FakeEngine via its
// recipe). Only the host report, `vm_stat`, the memory sample and `caffeinate` are faked. Never
// a real engine.
//
// Usage: node hold-process.ts <fake-engine recipe> <repo root> <lock path> [command...]
// Prints one JSON line `{"pid":…}` as soon as the child is started, before it is healthy, so
// that a test can always find it, and `held` once the cap is held.
import { mkdir, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport } from '@memfit/contracts';
import type { RunCommand } from '@memfit/footprint';
import { launchRecipe, loadRecipe } from '@memfit/recipes';
import { pidIsAlive } from '../../lock/index.ts';
import { GIB, MIB } from '../../phases/cache/ballast-size.ts';
import { fakeBallastTools, vmStatText } from '../../phases/cache/fakes.ts';
import { writeFillerFile } from '../../phases/cache/gguf-filler.ts';
import { ballastRunDir, realSweepTools, sweepOrphanedBallast } from '../../phases/cache/sweep.ts';
import { freeLoopbackPort } from '../../runner/engine.ts';
import { startCommand } from '../command.ts';
import { holdBallast, interruptSignal } from '../index.ts';
import { holdGuard, holdRegistry } from '../tools.ts';

const [recipePath, repoRoot, lockPath, ...command] = process.argv.slice(2);
if (recipePath === undefined || repoRoot === undefined || lockPath === undefined) {
  process.stderr.write('usage: hold-process.ts <recipe> <root> <lock path>\n');
  process.exit(2);
}

const PAGES = 1_000;
const MEM = GIB + 2 * PAGES * 16_384 + 2 * MIB;
const host: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'fixture',
  cores: { perf: 1, eff: 1, gpu: 1 },
  memBytes: MEM,
  wireLimitBytes: MEM,
  swapUsedBytes: 0,
  macos: 'fixture',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 100 * GIB,
  macClass: 'fixture',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: 'fake-llama-server' },
};

let wired = false;
const run: RunCommand = (file, args) => {
  const ok = (stdout: string) => Promise.resolve({ status: 'ok' as const, stdout, detail: '' });
  if (file === 'vm_stat') {
    return ok(vmStatText({ wired: PAGES + (wired ? PAGES : 0), anonymous: PAGES }));
  }
  if (args[1] === 'vm.swapusage') return ok('total = 0.00M  used = 0.00M  free = 0.00M');
  return Promise.resolve({ status: 'missing', stdout: '', detail: file });
};
const warn = (message: string): void => void process.stderr.write(`${message}\n`);

const interrupt = interruptSignal();
const result = await holdBallast(
  {
    enforcedGb: 1,
    signal: interrupt.signal,
    ...(command.length === 0
      ? {}
      : { command: { argv: command, onInterrupt: interrupt.onInterrupt } }),
    onHeld: () => process.stdout.write('held\n'),
    warn,
  },
  {
    probeHost: () => Promise.resolve(host),
    freeMemory: () => 0,
    lockPath,
    sweepBallast: (runDir, onWarning) =>
      sweepOrphanedBallast(runDir, realSweepTools({ warn: onWarning })),
    timestamp: () => new Date().toISOString(),
    isAlive: pidIsAlive,
    checkMs: 50,
    keepAwake: () => () => undefined,
    sampleMemory: () => Promise.resolve({ swapUsedBytes: 0, pressure: 'normal' }),
    startCommand,
    hasTerminal: () => false,
    commandGraceMs: 20_000,
    ballastTools: () =>
      fakeBallastTools({
        run,
        vmStatPath: 'vm_stat',
        runDir: ballastRunDir(lockPath),
        mkdir: async (path) => {
          await mkdir(path, { recursive: true, mode: 0o700 });
        },
        writeFiller: writeFillerFile,
        removeFile: (path) => rm(path, { force: true }),
        startLlama: async (_llamaServer, filler, signal) => {
          const engine = await launchRecipe(
            await loadRecipe(recipePath),
            { model: filler, port: await freeLoopbackPort(), ctx: 256 },
            {
              signal,
              cwd: repoRoot,
              guard: holdGuard,
              onSpawn: (pid) => process.stdout.write(`${JSON.stringify({ pid })}\n`),
            },
          );
          wired = true;
          return { pid: engine.pid, stop: engine.stop };
        },
        sleep: async (ms, signal) => {
          await delay(ms, undefined, { signal });
        },
        now: () => performance.now(),
        wireTimeoutMs: 60_000,
        registry: holdRegistry,
        pid: process.pid,
        warn,
      }),
  },
);
interrupt.dispose();
process.stdout.write(`${result.outcome}\n`);
if (result.outcome === 'released') process.exitCode = result.status ?? 0;
