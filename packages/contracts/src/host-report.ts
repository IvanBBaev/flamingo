import { z } from 'zod';

/** v0 marker: placeholder until P0-02 freezes this contract (data-contracts §2). */
export const HOST_REPORT_CONTRACT_VERSION = 0;

export const HOST_REPORT_SCHEMA_ID = 'memfit.host-report/0';

/** Placeholder schema; P0-02 replaces it with the frozen shape. */
export const hostReportSchema = z.looseObject({ schema: z.literal('memfit.host-report/0') });
export type HostReport = z.infer<typeof hostReportSchema>;
