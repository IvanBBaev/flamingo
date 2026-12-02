// Skeleton (P0-01). W1-04 replaces these stubs.
import { notImplemented, type GgufSummary, type MemoryBreakdown } from '@memfit/contracts';

/** Reads the GGUF header and tensor index without loading weights. */
export function readGgufSummary(_path: string): Promise<GgufSummary> {
  return notImplemented('gguf-meta.readGgufSummary');
}

/** Estimates weights, KV cache and compute buffers for a context length. */
export function memoryBreakdown(_summary: GgufSummary, _contextTokens: number): MemoryBreakdown {
  return notImplemented('gguf-meta.memoryBreakdown');
}
