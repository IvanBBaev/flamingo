// Test fixture (AC3 of P0-06): places a tiny ballast with the real placement code, the real
// signal registry, a real filler file and a real child process (the FakeEngine via its
// recipe), then waits to be interrupted. Only `vm_stat` is faked. Never a real engine.
//
// Usage: node sigint-ballast.ts <placed|placing> <fake-engine recipe> <repo root> <run dir>
// Prints one JSON line `{"pid":…,"filler":"…"}` once the child runs.
import { mkdir, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport } from '@memfit/contracts';
import type { RunCommand } from '@memfit/footprint';
import { launchRecipe, loadRecipe } from '@memfit/recipes';
import { freeLoopbackPort } from '../../../runner/engine.ts';
import { placeBallast } from '../ballast.ts';
import { GIB, MIB } from '../ballast-size.ts';
import { fakeBallastTools, vmStatText } from '../fakes.ts';
import { writeFillerFile } from '../gguf-filler.ts';
import { ballastRegistry } from '../registry.ts';

const [mode, recipePath, repoRoot, runDir] = process.argv.slice(2);
if (
  (mode !== 'placed' && mode !== 'placing') ||
  recipePath === undefined ||
  repoRoot === undefined ||
  runDir === undefined
) {
  process.stderr.write('usage: sigint-ballast.ts <placed|placing> <recipe> <root> <run dir>\n');
  process.exit(2);
}

const PAGES = 1_000;
let wired = false;
const run: RunCommand = (file) =>
  Promise.resolve(
    file === 'vm_stat'
      ? {
          status: 'ok',
          stdout: vmStatText({ wired: PAGES + (wired ? PAGES : 0), anonymous: PAGES }),
          detail: '',
        }
      : { status: 'missing', stdout: '', detail: file },
  );

const tools = fakeBallastTools({
  run,
  vmStatPath: 'vm_stat',
  runDir,
  mkdir: async (path) => {
    await mkdir(path, { recursive: true, mode: 0o700 });
  },
  writeFiller: writeFillerFile,
  removeFile: (path) => rm(path, { force: true }),
  startLlama: async (_llamaServer, filler, signal) => {
    const port = await freeLoopbackPort();
    const engine = await launchRecipe(
      await loadRecipe(recipePath),
      { model: filler, port, ctx: 256 },
      { signal, cwd: repoRoot },
    );
    // In `placing` mode the filler never shows up as wired: placement keeps polling.
    wired = mode === 'placed';
    process.stdout.write(`${JSON.stringify({ pid: engine.pid, filler })}\n`);
    return { pid: engine.pid, stop: engine.stop };
  },
  sleep: async (ms, signal) => {
    await delay(ms, undefined, { signal });
  },
  now: () => performance.now(),
  pollMs: 50,
  wireTimeoutMs: 600_000,
  registry: ballastRegistry,
  pid: process.pid,
  warn: (message) => process.stderr.write(`${message}\n`),
});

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

// Keep the process alive, as the engine run would, until a signal ends it.
setInterval(() => undefined, 60_000);

placeBallast({ enforcedGb: 1, host, freeBytes: 0 }, tools).then(
  (placed) => process.stderr.write(`placed: ${placed.enforcement.mode}\n`),
  (error: unknown) => process.stderr.write(`placement ended: ${String(error)}\n`),
);
