// The ballast tools of `hold`. Everywhere else an interrupt ends the run, so the ballast registry
// and the engine guard kill the ballast at once. A held command may go on after a Ctrl-C (to save
// its results, or because Ctrl-C only stops one answer) and must keep its cap until it has ended.
// So here only the exit of this process kills the ballast; `holdBallast` releases it otherwise.
import { existsSync } from 'node:fs';
import { runCommand } from '@memfit/footprint';
import { createEngineGuard, launchRecipe, loadRecipe, type GuardHost } from '@memfit/recipes';
import type { BallastTools } from '../phases/cache/ballast.ts';
import { createBallastRegistry, type SignalHost } from '../phases/cache/registry.ts';
import {
  BALLAST_CTX,
  BALLAST_RECIPE_FILE,
  ballastRecipe,
  ballastRecipeCandidates,
  realBallastTools,
} from '../phases/cache/tools.ts';
import { freeLoopbackPort } from '../runner/engine.ts';

/** This process as seen by a registry or guard that must not react to interrupts. */
const exitOnlyHost: SignalHost & GuardHost = {
  pid: process.pid,
  on: (event, listener) => event === 'exit' && process.on(event, listener),
  off: (event, listener) => event === 'exit' && process.off(event, listener),
  prependListener: (event, listener) =>
    event === 'exit' && process.prependListener(event, listener),
  removeListener: (event, listener) => event === 'exit' && process.off(event, listener),
  listenerCount: (event) => process.listenerCount(event),
  kill: (pid, signal) => process.kill(pid, signal),
};

export const holdRegistry = createBallastRegistry({ host: exitOnlyHost });
export const holdGuard = createEngineGuard(exitOnlyHost);

/** The real ballast tools with a ballast that outlives an interrupt (never used by the gate). */
export function holdBallastTools(warn: (message: string) => void): BallastTools {
  return {
    ...realBallastTools({ warn }),
    registry: holdRegistry,
    startLlama: async (llamaServer, filler, signal) => {
      const path = ballastRecipeCandidates(undefined).find((candidate) => existsSync(candidate));
      if (path === undefined) throw new Error(`${BALLAST_RECIPE_FILE} not found`);
      const help = await runCommand(llamaServer, ['--help']);
      const recipe = ballastRecipe(await loadRecipe(path), llamaServer, help.stdout);
      const port = await freeLoopbackPort();
      const engine = await launchRecipe(
        recipe,
        { model: filler, port, ctx: BALLAST_CTX },
        { signal, guard: holdGuard },
      );
      return { pid: engine.pid, stop: engine.stop };
    },
  };
}
