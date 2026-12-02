import { z } from 'zod';

/** v0 marker: placeholder until P0-02 freezes this contract (data-contracts §2). */
export const MEMORY_CONTRACT_VERSION = 0;

/** Placeholder schema; P0-02 replaces it with the frozen shape. */
export const memorySampleSchema = z.looseObject({});
export type MemorySample = z.infer<typeof memorySampleSchema>;

/** Placeholder schema; P0-02 replaces it with the frozen shape. */
export const memorySeriesSchema = z.looseObject({});
export type MemorySeries = z.infer<typeof memorySeriesSchema>;
