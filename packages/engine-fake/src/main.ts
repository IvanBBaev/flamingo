import { parseFakeEngineArgs, type ResolvedFakeEngineOptions } from './options.ts';
import { createFakeEngine, FAKE_ENGINE_HOST, type FakeEngine } from './server.ts';

/** First stdout line of a started FakeEngine; `startFakeEngine` waits for it. */
export const LISTENING_PREFIX = 'memfit-fake-engine listening on ';

/**
 * Entry point of `bin.mjs`: parse flags, listen on loopback, stop on SIGTERM / SIGINT.
 * `--version` prints `memfit-fake-engine version <v>` and exits; `--engine-version <v>` next
 * to it sets what it prints.
 */
export async function main(argv: readonly string[]): Promise<void> {
  let engine: FakeEngine;
  try {
    const asksVersion =
      argv.includes('--version') &&
      (argv.length === 1 || argv.some((arg) => arg.startsWith('--engine-version')));
    const options = parseFakeEngineArgs(
      asksVersion ? argv.filter((arg) => arg !== '--version') : argv,
    );
    if (asksVersion) {
      process.stdout.write(`memfit-fake-engine version ${options.engineVersion}\n`);
      return;
    }
    engine = createFakeEngine(options, () => dieAs(options));
  } catch (error: unknown) {
    process.stderr.write(`memfit-fake-engine: ${(error as Error).message}\n`);
    process.exitCode = 2;
    return;
  }
  const port = await engine.listen();
  process.stdout.write(`${LISTENING_PREFIX}http://${FAKE_ENGINE_HOST}:${port}\n`);
  const stop = (): void => {
    void engine.close().then(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

/** Ends this process as the `die*` options script it. */
function dieAs(options: ResolvedFakeEngineOptions): void {
  // Writes to a stderr pipe or file are synchronous on macOS and Linux.
  if (options.dieStderr !== '') process.stderr.write(`${options.dieStderr}\n`);
  if (typeof options.dieWith === 'number') process.exit(options.dieWith);
  // Without our own handler the signal has its default effect.
  process.removeAllListeners(options.dieWith);
  process.kill(process.pid, options.dieWith);
}
