import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const GATEWAY_CONTRACT_VERSION = 0;

export const GATEWAY_CONFIG_SCHEMA_ID = 'memfit.gateway-config/0';

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const gatewayConfigSchema = z.looseObject({ schema: z.literal('memfit.gateway-config/0') });
export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;
