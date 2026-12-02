// Skeleton (P0-01). P0-11 replaces these stubs.
import { notImplemented } from '@memfit/contracts';

export type K2Result = {
  readonly passed: number;
  readonly total: number;
};

/** Runs the K2 task set against an OpenAI-compatible endpoint. */
export function runK2Eval(_endpoint: string): Promise<K2Result> {
  return notImplemented('k2-eval.runK2Eval');
}
