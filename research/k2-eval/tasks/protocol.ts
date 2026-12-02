// The line protocol between ./harness.ts (parent) and ./runner.ts (child).

/** Environment variable that carries the per-run nonce to the child. */
export const NONCE_ENV = 'K2_RESULT_NONCE';
/** Prefix of the single result line the child prints: `K2RESULT <nonce> <json>`. */
export const RESULT_TAG = 'K2RESULT';

export type RunnerLine = {
  readonly verdict: 'pass' | 'fail';
  readonly detail: string;
};
