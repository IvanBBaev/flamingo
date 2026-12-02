import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const GGUF_CONTRACT_VERSION = 0;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const ggufSummarySchema = z.looseObject({});
export type GgufSummary = z.infer<typeof ggufSummarySchema>;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const memoryBreakdownSchema = z.looseObject({});
export type MemoryBreakdown = z.infer<typeof memoryBreakdownSchema>;
