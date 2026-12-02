import { z } from 'zod';

/** v0 marker: placeholder until P0-03 freezes this contract (data-contracts §2). */
export const RECIPE_CONTRACT_VERSION = 0;

export const RECIPE_SCHEMA_ID = 'memfit.recipe/0';

/** Placeholder schema; P0-03 replaces it with the frozen shape. */
export const recipeSchema = z.looseObject({ schema: z.literal('memfit.recipe/0') });
export type Recipe = z.infer<typeof recipeSchema>;
