// Skeleton (P0-01). W1-02 replaces these stubs.
import { notImplemented, type Capabilities, type LaunchSpec } from '@memfit/contracts';

/** Probes an installed `llama-server` binary. */
export function probeLlamaServer(_binary: string): Promise<Capabilities> {
  return notImplemented('engine-llama.probeLlamaServer');
}

/** Maps a LaunchSpec to an argv array (never a shell string). */
export function toArgv(_spec: LaunchSpec): readonly string[] {
  return notImplemented('engine-llama.toArgv');
}
