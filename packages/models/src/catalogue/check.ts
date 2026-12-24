import { join } from 'node:path';
import type { CatalogueEntry, CheckOptions, CheckReport } from '@memfit/contracts';
import { refusalReason } from '@memfit/net';
import { CATALOGUE_FILE, CatalogueError, readCatalogueJson, validateCatalogue } from './load.ts';
import { modelUrl } from './url.ts';

function entryCount(value: unknown): number {
  const models = (value as { models?: unknown } | null)?.models;
  return Array.isArray(models) ? models.length : 0;
}

/** Problems the schema cannot see: duplicates, and a URL `memfit pull` could not call. */
function entryErrors(models: readonly CatalogueEntry[]): string[] {
  const errors: string[] = [];
  const sources = new Map<string, number>();
  const hashes = new Map<string, number>();
  models.forEach((model, index) => {
    const url = modelUrl(model.source);
    const sameSource = sources.get(url);
    if (sameSource === undefined) sources.set(url, index);
    else errors.push(`models[${index}].source: the same file as models[${sameSource}]`);
    const sameHash = hashes.get(model.sha256);
    if (sameHash === undefined) hashes.set(model.sha256, index);
    else errors.push(`models[${index}].sha256: the same sha256 as models[${sameHash}]`);
    const reason = refusalReason(new URL(url), 'model-download');
    if (reason !== null) errors.push(`models[${index}].source: ${reason}`);
  });
  return errors;
}

/**
 * Gate check (`scripts/check-recipes.mjs`): `catalogue/models.json` must exist, pass the strict
 * catalogue schema, name no file and no sha256 twice, and hold only URLs that `@memfit/net`
 * accepts for `model-download`. `checked` is the number of entries.
 */
export async function checkAll(options: CheckOptions): Promise<CheckReport> {
  let checked = 0;
  let problems: readonly string[];
  try {
    const value = await readCatalogueJson(join(options.repoRoot, CATALOGUE_FILE));
    checked = entryCount(value);
    const result = validateCatalogue(value);
    problems = result.ok ? entryErrors(result.catalogue.models) : result.errors;
  } catch (error) {
    if (!(error instanceof CatalogueError)) throw error;
    problems = [error.message];
  }
  return {
    ok: problems.length === 0,
    checked,
    errors: problems.map((line) => `${CATALOGUE_FILE}: ${line}`),
  };
}
