import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const PLAN_CONTRACT_VERSION = 0;

export const BUDGET_PLAN_SCHEMA_ID = 'memfit.plan/0';

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const budgetPlanSchema = z.looseObject({ schema: z.literal('memfit.plan/0') });
export type BudgetPlan = z.infer<typeof budgetPlanSchema>;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const planOutcomeSchema = z.looseObject({});
export type PlanOutcome = z.infer<typeof planOutcomeSchema>;
