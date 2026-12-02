import { z } from 'zod';

/** v0 marker: placeholder until P0-07 freezes this contract (data-contracts §2). */
export const PARITY_CONTRACT_VERSION = 0;

/** Placeholder schema; P0-07 replaces it with the frozen shape. */
export const parityReportSchema = z.looseObject({});
export type ParityReport = z.infer<typeof parityReportSchema>;
