// Skeleton (P0-01). P0-03 replaces these stubs.
import {
  notImplemented,
  type CheckOptions,
  type CheckReport,
  type Recipe,
} from '@memfit/contracts';

/** Loads and validates one recipe file. */
export function loadRecipe(_path: string): Promise<Recipe> {
  return notImplemented('recipes.loadRecipe');
}

/** Validates every `recipes/*.json` file. The skeleton has none, so it reports ok. */
export function checkAll(_options: CheckOptions): Promise<CheckReport> {
  return Promise.resolve({ ok: true, checked: 0, errors: [] });
}
