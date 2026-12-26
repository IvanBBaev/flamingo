import { buildIdentity } from './identity.ts';
import { createServer } from 'node:net';
import {
  checkVersion,
  EngineExitError,
  expandRecipe,
  launchRecipe,
  loadRecipe,
  probeVersion,
  RecipeError,
  usedPlaceholders,
} from '@memfit/recipes';
import type { Recipe } from '@memfit/contracts';
import { EngineDeathError, exitOf, type EngineExit } from './death.ts';
import type { EngineSession, LaunchedEngine, LaunchValues } from './index.ts';

const PORT_TOKEN = '${port}';
const PORT_MARK = '\u0000port\u0000';

/**
 * The launch argv as a record stores it: every placeholder expanded except `${port}`, which
 * changes from run to run and would otherwise change the record id of identical runs.
 */
export function recordedArgv(recipe: Recipe, values: Parameters<typeof expandRecipe>[1]): string[] {
  const marked: Recipe = {
    ...recipe,
    launch: {
      ...recipe.launch,
      argv: recipe.launch.argv.map((a) => a.replaceAll(PORT_TOKEN, PORT_MARK)),
    },
  };
  return expandRecipe(marked, values).argv.map((a) => a.replaceAll(PORT_MARK, PORT_TOKEN));
}

/** A free TCP port on 127.0.0.1, picked by the OS. */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/**
 * How the engine ended before it was healthy; null for a launch that failed for another reason.
 * The launcher has a typed error for an exit only. A spawned engine that neither exited nor was
 * aborted has one failure left: it did not become healthy in time.
 */
function launchExit(error: unknown, spawned: boolean): EngineExit | null {
  if (error instanceof EngineExitError) return exitOf(error.exit.code, error.exit.signal);
  return spawned && error instanceof RecipeError ? { class: 'timeout' } : null;
}

export type RecipeEngineOptions = {
  /** Working directory of the version probe and the engine (relative argv[0]); default: ours. */
  readonly cwd?: string;
  /** Picks the engine's port; default: a free loopback port. */
  readonly port?: () => Promise<number>;
};

/**
 * Opens a recipe file with `@memfit/recipes`: loads and validates it, probes the engine
 * version once, checks it against the recipe's `versions` range, and launches it per workload
 * on a fresh loopback port.
 */
export async function openRecipeEngine(
  recipePath: string,
  options: RecipeEngineOptions = {},
): Promise<EngineSession> {
  const recipe = await loadRecipe(recipePath);
  const cwd = options.cwd === undefined ? {} : { cwd: options.cwd };
  const version = await probeVersion(recipe, cwd);
  const pickPort = options.port ?? freeLoopbackPort;
  return {
    build: await buildIdentity(recipe, options.cwd),
    recipeId: recipe.id,
    version,
    versions: recipe.versions,
    versionCheck: checkVersion(version, recipe.versions),
    basePath: recipe.api.basePath,
    logprobs: recipe.api.logprobs,
    usesCapMib: usedPlaceholders(recipe).includes('capMib'),
    async launch(
      values: LaunchValues,
      signal?: AbortSignal,
      onStart?: (pid: number) => void,
    ): Promise<LaunchedEngine> {
      const port = await pickPort();
      const recipeValues = { ...values, port };
      // Expanded first so a bad recipe fails before anything is spawned.
      const argv = recordedArgv(recipe, recipeValues);
      let spawned = false;
      try {
        const engine = await launchRecipe(recipe, recipeValues, {
          ...cwd,
          onSpawn: (pid) => {
            spawned = true;
            onStart?.(pid);
          },
          ...(signal === undefined ? {} : { signal }),
        });
        return {
          baseUrl: engine.url,
          pid: engine.pid,
          argv,
          exited: engine.exited.then(({ code, signal: by }) => exitOf(code, by)),
          stderrTail: engine.stderrTail,
          stop: engine.stop,
        };
      } catch (error) {
        const exit = signal?.aborted ? null : launchExit(error, spawned);
        if (exit === null) throw error;
        const tail = error instanceof EngineExitError ? error.stderrTail : '';
        throw new EngineDeathError(error instanceof Error ? error.message : '', exit, argv, tail);
      }
    },
  };
}
