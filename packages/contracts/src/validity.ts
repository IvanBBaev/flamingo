import { z } from 'zod';

/** v0 marker: placeholder until P0-05 freezes this contract (data-contracts §2). */
export const VALIDITY_CONTRACT_VERSION = 0;

/** Placeholder schema; P0-05 replaces it with the frozen shape. */
export const validityReportSchema = z.looseObject({});
export type ValidityReport = z.infer<typeof validityReportSchema>;
