import { fileURLToPath } from 'node:url';
import { LISTENING_PREFIX } from './main.ts';
import { fakeEngineArgs, type FakeEngineOptions } from './options.ts';
import { createFakeEngine, FAKE_ENGINE_HOST } from './server.ts';

export {
  FAKE_DEATH_SIGNALS,
  FAKE_ENGINE_DEFAULTS,
  FAKE_ENGINE_VERSION,
  FAKE_TOKENIZERS,
  FAKE_USAGES,
  fakeEngineArgs,
  parseFakeEngineArgs,
  resolveOptions,
  type FakeCachedTokens,
  type FakeDeathSignal,
  type FakeEngineOptions,
  type FakeTokenizer,
  type FakeUsage,
  type ResolvedFakeEngineOptions,
} from './options.ts';
export { createFakeEngine, FAKE_ENGINE_HOST, type FakeEngine } from './server.ts';
export {
  countTokens,
  generateTokens,
  IRREGULAR_BREAK_WORDS,
  promptTokens,
  VOCABULARY,
  type FakeToken,
  type PromptTokenizer,
} from './tokens.ts';
export { LISTENING_PREFIX } from './main.ts';

/** Recipe that launches FakeEngine at 1000 tok/s decode and 50 000 tok/s prefill (run from the repository root). */
export const FAKE_ENGINE_RECIPE = fileURLToPath(
  new URL('../recipes/fake-engine.json', import.meta.url),
);

/** Absolute path of the FakeEngine executable: `node <FAKE_ENGINE_BIN> --port <n> ...`. */
export const FAKE_ENGINE_BIN = fileURLToPath(new URL('../bin.mjs', import.meta.url));

/** Node flags for the child, so its stderr carries no type-stripping warning. */
export const FAKE_ENGINE_NODE_ARGS = ['--disable-warning=ExperimentalWarning'] as const;

export type FakeEngineHandle = {
  /** Base URL of the OpenAI-compatible endpoint on loopback, e.g. `http://127.0.0.1:8080`. */
  readonly url: string;
  readonly pid: number;
  stop(): Promise<void>;
};

/** The part of a spawned child that `startFakeEngine` uses (a `node:child_process` child). */
export interface ChildLike {
  readonly pid?: number | undefined;
  readonly stdout: NodeJS.ReadableStream | null;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: 'error', listener: (error: Error) => void): this;
}

/**
 * Starts children; pass `spawn` from `node:child_process`. FakeEngine itself may not spawn
 * (overview §3 rule 4), so the caller lends it the capability.
 */
export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: { stdio: ['ignore', 'pipe', 'inherit'] },
) => ChildLike;

export type StartOptions = {
  /** Run FakeEngine as a real child process; without it, it runs in this process. */
  readonly spawn?: SpawnLike;
  /** Milliseconds to wait for the child's listening line. */
  readonly timeoutMs?: number;
};

const STOP_GRACE_MS = 2000;

/**
 * Starts FakeEngine on a loopback port. With `start.spawn` it is a real child process
 * (`node bin.mjs ...`), so spawn, signals and footprint are exercised for real; without it,
 * the server runs inside this process (`pid` is this process).
 */
export async function startFakeEngine(
  options: FakeEngineOptions = {},
  start: StartOptions = {},
): Promise<FakeEngineHandle> {
  if (start.spawn === undefined) {
    const engine = createFakeEngine(options);
    const port = await engine.listen();
    return { url: `http://${FAKE_ENGINE_HOST}:${port}`, pid: process.pid, stop: engine.close };
  }
  const child = start.spawn(
    process.execPath,
    [...FAKE_ENGINE_NODE_ARGS, FAKE_ENGINE_BIN, ...fakeEngineArgs({ port: 0, ...options })],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', () => resolve());
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
  };
  try {
    const url = await waitForListening(child, start.timeoutMs ?? 10_000);
    if (child.pid === undefined) throw new Error('FakeEngine child has no pid');
    return { url, pid: child.pid, stop };
  } catch (error: unknown) {
    await stop();
    throw error;
  }
}

function waitForListening(child: ChildLike, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdout = child.stdout;
    if (stdout === null) {
      reject(new Error('FakeEngine child has no stdout pipe'));
      return;
    }
    let buffered = '';
    const timer = setTimeout(
      () => reject(new Error(`FakeEngine did not listen within ${timeoutMs} ms`)),
      timeoutMs,
    );
    const onData = (data: Buffer | string): void => {
      buffered += data.toString();
      const line = buffered.split('\n').find((candidate) => candidate.startsWith(LISTENING_PREFIX));
      if (line === undefined) return;
      clearTimeout(timer);
      stdout.removeListener('data', onData);
      // Keep draining stdout so the child never blocks on a full pipe.
      stdout.resume();
      resolve(line.slice(LISTENING_PREFIX.length).trim());
    };
    stdout.on('data', onData);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`FakeEngine exited before listening (code ${code}, signal ${signal})`));
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
