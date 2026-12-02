// Skeleton (P0-01). W2-03 replaces these stubs.
import { notImplemented, type BudgetPlan } from '@memfit/contracts';

export type SupervisorHandle = {
  stop(): Promise<void>;
};

/** Starts the engine for a plan and keeps it inside the budget. */
export function supervise(_plan: BudgetPlan): Promise<SupervisorHandle> {
  return notImplemented('supervisor.supervise');
}
