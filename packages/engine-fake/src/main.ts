import { parseFakeEngineArgs } from './options.ts';
import { createFakeEngine, FAKE_ENGINE_HOST, type FakeEngine } from './server.ts';

/** First stdout line of a started FakeEngine; `startFakeEngine` waits for it. */
export const LISTENING_PREFIX = 'memfit-fake-engine listening on ';

/** Version FakeEngine prints for `--version` (a recipe's version probe matches it). */
export const FAKE_ENGINE_VERSION = '0.0.0';

/**
 * Entry point of `bin.mjs`: parse flags, listen on loopback, stop on SIGTERM / SIGINT.
 * `--version` prints `memfit-fake-engine version <v>` and exits.
 */
export async function main(argv: readonly string[]): Promise<void> {
  if (argv.length === 1 && argv[0] === '--version') {
    process.stdout.write(`memfit-fake-engine version ${FAKE_ENGINE_VERSION}\n`);
    return;
  }
  let engine: FakeEngine;
  try {
    engine = createFakeEngine(parseFakeEngineArgs(argv));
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
