import { z } from 'zod';

/** v0 marker: placeholder until P0-06 freezes this contract (data-contracts §2). */
export const CACHE_STATE_CONTRACT_VERSION = 0;

/** Placeholder schema; P0-06 replaces it with the frozen shape. */
export const cacheStateSchema = z.looseObject({});
export type CacheState = z.infer<typeof cacheStateSchema>;

/** Placeholder schema; P0-06 replaces it with the frozen shape. */
export const enforcementReportSchema = z.looseObject({});
export type EnforcementReport = z.infer<typeof enforcementReportSchema>;
