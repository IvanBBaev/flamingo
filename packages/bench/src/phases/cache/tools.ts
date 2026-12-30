// The real tools of the cache phase: `vm_stat`, `sysctl`, `vmtouch`, `llama-server`, files under
// `~/.memfit/run`. The gate never calls these; tests inject fakes (ADR 0002 §5).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Recipe } from '@memfit/contracts';
import { runCommand, TOOL_PATHS } from '@memfit/footprint';
import { launchRecipe, loadRecipe, type EngineGuard } from '@memfit/recipes';
import { freeLoopbackPort } from '../../runner/engine.ts';
import type { BallastProcess, BallastTools } from './ballast.ts';
import { DEFAULT_FILLER_SHAPE, writeFillerFile } from './gguf-filler.ts';
import { ballastRegistry } from './registry.ts';
import { VMTOUCH_MAX_FILE } from './residency.ts';

/** The recipe whose launch argv the `llama-server --mlock` ballast derives from. */
export const BALLAST_RECIPE_FILE = 'llama-cpp-brew.json';
/** Extra arguments of the ballast server: wire the weights, stay on the CPU, keep it small. */
export const BALLAST_LLAMA_ARGS = [
  '--mlock',
  '--n-gpu-layers',
  '0',
  '--no-warmup',
  '--batch-size',
  '32',
  '--ubatch-size',
  '32',
] as const;
/** Context of the ballast server: only big enough to start. */
export const BALLAST_CTX = 256;

const STOP_GRACE_MS = 5_000;

/**
 * Derives the ballast recipe from the llama.cpp recipe: `argv[0]` becomes the probed
 * `llama-server` path and the ballast arguments are appended.
 */
export function ballastRecipe(base: Recipe, llamaServer: string, help = ''): Recipe {
  const [, ...rest] = base.launch.argv;
  const args =
    help.includes('--load-mode') && /\bmlock\b/.test(help)
      ? ['--load-mode', 'mlock', ...BALLAST_LLAMA_ARGS.slice(1)]
      : BALLAST_LLAMA_ARGS;
  return {
    ...base,
    id: `${base.id}-ballast`,
    launch: { ...base.launch, argv: [llamaServer, ...rest, ...args] },
  };
}

/**
 * Candidate paths of the llama.cpp recipe: beside `--recipe`, then the repository's `recipes/`,
 * seen from the source file and from the bundle (`dist/memfit.mjs`).
 */
export function ballastRecipeCandidates(
  recipeFlag: string | undefined,
  moduleUrl: string = import.meta.url,
): string[] {
  const candidates = ['../../../../../recipes/', '../recipes/'].map((dir) =>
    join(fileURLToPath(new URL(dir, moduleUrl)), BALLAST_RECIPE_FILE),
  );
  if (recipeFlag !== undefined) {
    candidates.unshift(join(dirname(resolve(recipeFlag)), BALLAST_RECIPE_FILE));
  }
  return [...new Set(candidates)];
}

/**
 * Starts the `llama-server` that wires the filler. Without a `guard` an interrupt of this
 * process ends it at once; `hold` passes a guard that lets it outlive one.
 */
export async function startLlama(
  recipeFlag: string | undefined,
  llamaServer: string,
  filler: string,
  signal: AbortSignal,
  guard?: EngineGuard,
): Promise<BallastProcess> {
  const path = ballastRecipeCandidates(recipeFlag).find((candidate) => existsSync(candidate));
  if (path === undefined) throw new Error(`${BALLAST_RECIPE_FILE} not found`);
  const help = await runCommand(llamaServer, ['--help']);
  const recipe = ballastRecipe(await loadRecipe(path), llamaServer, help.stdout);
  const port = await freeLoopbackPort();
  const engine = await launchRecipe(
    recipe,
    { model: filler, port, ctx: BALLAST_CTX },
    { signal, ...(guard === undefined ? {} : { guard }) },
  );
  return { pid: engine.pid, stop: engine.stop };
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/** `vmtouch -l` locks the file into memory and stays in the foreground until signalled. */
function startVmtouchLock(
  vmtouch: string,
  filler: string,
  signal: AbortSignal,
): Promise<BallastProcess> {
  return new Promise((resolvePromise, reject) => {
    signal.throwIfAborted();
    const child = spawn(vmtouch, ['-l', '-m', VMTOUCH_MAX_FILE, filler], {
      detached: true,
      stdio: 'ignore',
    });
    const exited = new Promise<void>((done) => {
      child.once('exit', () => done());
    });
    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> => {
      stopping ??= (async () => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
        signalGroup(child.pid, 'SIGTERM');
        const outcome = await Promise.race([
          exited.then(() => 'exited' as const),
          delay(STOP_GRACE_MS, 'timeout' as const),
        ]);
        if (outcome === 'timeout') {
          signalGroup(child.pid, 'SIGKILL');
          await exited;
        }
      })();
      return stopping;
    };
    child.once('error', (error) => reject(error));
    child.once('spawn', () => {
      if (child.pid === undefined) {
        reject(new Error(`cannot start ${vmtouch}`));
        return;
      }
      if (signal.aborted) {
        void stop().then(() => reject(signal.reason));
        return;
      }
      resolvePromise({ pid: child.pid, stop });
    });
  });
}

export type RealBallastOptions = {
  /** `--recipe` of the run; the ballast recipe is looked for beside it. */
  readonly recipeFlag?: string;
  readonly warn?: (message: string) => void;
};

/** The real ballast tools (never used by the gate). */
export function realBallastTools(options: RealBallastOptions = {}): BallastTools {
  return {
    run: runCommand,
    vmStatPath: TOOL_PATHS.vmStat,
    sysctlPath: TOOL_PATHS.sysctl,
    runDir: join(homedir(), '.memfit', 'run'),
    mkdir: async (path) => {
      await mkdir(path, { recursive: true, mode: 0o700 });
    },
    writeFiller: writeFillerFile,
    removeFile: (path) => rm(path, { force: true }),
    startLlama: (llamaServer, filler, signal) =>
      startLlama(options.recipeFlag, llamaServer, filler, signal),
    startVmtouchLock,
    sleep: async (ms, signal) => {
      await delay(ms, undefined, { signal });
    },
    now: () => performance.now(),
    warn: options.warn ?? ((message) => process.stderr.write(`memfit bench: ${message}\n`)),
    registry: ballastRegistry,
    shape: DEFAULT_FILLER_SHAPE,
    pid: process.pid,
    pollMs: 500,
    wireTimeoutMs: 120_000,
  };
}
