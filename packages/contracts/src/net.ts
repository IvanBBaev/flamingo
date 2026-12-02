import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const NET_CONTRACT_VERSION = 0;

export const NET_CALL_SCHEMA_ID = 'memfit.net-call/0';

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const netCallSchema = z.looseObject({ schema: z.literal('memfit.net-call/0') });
export type NetCall = z.infer<typeof netCallSchema>;
