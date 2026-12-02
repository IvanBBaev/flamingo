import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const STATS_CONTRACT_VERSION = 0;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const engineStatsSchema = z.looseObject({});
export type EngineStats = z.infer<typeof engineStatsSchema>;
