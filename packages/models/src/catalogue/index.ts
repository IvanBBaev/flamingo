// Skeleton (P0-01). W1-08 replaces these stubs.
import {
  notImplemented,
  type CatalogueEntry,
  type CheckOptions,
  type CheckReport,
} from '@memfit/contracts';

/** Loads `catalogue/models.json`. */
export function loadCatalogue(_repoRoot: string): Promise<readonly CatalogueEntry[]> {
  return notImplemented('models.loadCatalogue');
}

/** Validates the catalogue. The skeleton has none, so it reports ok. */
export function checkAll(_options: CheckOptions): Promise<CheckReport> {
  return Promise.resolve({ ok: true, checked: 0, errors: [] });
}
