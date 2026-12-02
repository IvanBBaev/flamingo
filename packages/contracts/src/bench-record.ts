import { z } from 'zod';

/** v0 marker: placeholder until P0-04 freezes this contract (data-contracts §2). */
export const BENCH_RECORD_CONTRACT_VERSION = 0;

export const BENCH_RECORD_SCHEMA_ID = 'memfit.bench-record/0';

/** Placeholder schema; P0-04 replaces it with the frozen shape. */
export const benchRecordSchema = z.looseObject({ schema: z.literal('memfit.bench-record/0') });
export type BenchRecord = z.infer<typeof benchRecordSchema>;
