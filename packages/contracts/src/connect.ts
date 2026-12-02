import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const CONNECT_CONTRACT_VERSION = 0;

export const AGENT_RECIPE_SCHEMA_ID = 'memfit.agent-recipe/0';

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const agentRecipeSchema = z.looseObject({ schema: z.literal('memfit.agent-recipe/0') });
export type AgentRecipe = z.infer<typeof agentRecipeSchema>;

export const CONNECT_RECORD_SCHEMA_ID = 'memfit.connect-record/0';

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const connectRecordSchema = z.looseObject({ schema: z.literal('memfit.connect-record/0') });
export type ConnectRecord = z.infer<typeof connectRecordSchema>;
