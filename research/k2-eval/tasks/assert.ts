// Helpers for hidden checks. Every failure is an AssertionError, so a failed check reads the
// same whichever helper threw.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CandidateModule } from './types.ts';

export { assert };

/** Deep strict equality with a short label. */
export function eq(actual: unknown, expected: unknown, label: string): void {
  assert.deepStrictEqual(actual, expected, label);
}

/** Reads an exported function from the candidate, failing if it is missing. */
export function fn<F extends (...args: never[]) => unknown>(mod: CandidateModule, name: string): F {
  const value = mod[name];
  assert.equal(typeof value, 'function', `export \`${name}\` must be a function`);
  return value as F;
}

/** Reads an exported class (any constructor) from the candidate. */
export function ctor<C extends abstract new (...args: never[]) => unknown>(
  mod: CandidateModule,
  name: string,
): C {
  const value = mod[name];
  assert.equal(typeof value, 'function', `export \`${name}\` must be a class`);
  return value as C;
}

/** Asserts that `run` throws (or rejects); optionally that the message matches. */
export async function throwsErr(run: () => unknown, label: string, match?: RegExp): Promise<void> {
  let threw = false;
  let message = '';
  try {
    await run();
  } catch (error) {
    threw = true;
    message = error instanceof Error ? error.message : String(error);
  }
  assert.ok(threw, `${label}: expected an error`);
  if (match !== undefined) assert.match(message, match, `${label}: error message`);
}

/** Seeded PRNG (mulberry32): the same seed always yields the same sequence. */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded integer in [lo, hi]. */
export function randInt(next: () => number, lo: number, hi: number): number {
  return lo + Math.floor(next() * (hi - lo + 1));
}

/** Runs `body` with a fresh temporary directory and always removes it afterwards. */
export async function withTempDir<T>(body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'k2-task-'));
  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A promise with its resolve and reject exposed, for driving async code step by step. */
export type Deferred<T> = {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
};

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every already-queued microtask and immediate run. */
export async function flush(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
