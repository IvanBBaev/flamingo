// Skeleton (P0-01). P0-04 replaces these stubs.
import { notImplemented } from '@memfit/contracts';

export type FakeEngineOptions = {
  readonly seed?: number;
  readonly decodeRate?: number;
  readonly prefillRate?: number;
};

export type FakeEngineHandle = {
  /** Base URL of the OpenAI-compatible endpoint on loopback. */
  readonly url: string;
  readonly pid: number;
  stop(): Promise<void>;
};

/** Starts FakeEngine as a child process on a loopback port. */
export function startFakeEngine(_options: FakeEngineOptions = {}): Promise<FakeEngineHandle> {
  return notImplemented('engine-fake.startFakeEngine');
}
