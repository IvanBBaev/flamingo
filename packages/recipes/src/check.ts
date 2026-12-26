import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckOptions, CheckReport } from '@memfit/contracts';
import { validateRecipe } from './load.ts';

async function listRecipeFiles(dir: string): Promise<string[] | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Errors of one recipe file, each prefixed with its repository-relative path. */
async function checkFile(dir: string, name: string): Promise<string[]> {
  const where = `recipes/${name}`;
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(dir, name), 'utf8'));
  } catch (error) {
    return [`${where}: not valid JSON (${(error as Error).message})`];
  }
  const result = validateRecipe(value);
  if (!result.ok) return result.errors.map((line) => `${where}: ${line}`);
  const expectedId = name.slice(0, -'.json'.length);
  if (result.recipe.id !== expectedId) {
    return [`${where}: id "${result.recipe.id}" does not match the file name`];
  }
  return [];
}

/**
 * Gate check (`scripts/check-recipes.mjs`): every `recipes/*.json` under `repoRoot` must pass
 * the strict `Recipe` schema, carry no command substitution in any argv or env value, use only
 * the fixed placeholders and both `${model}` and `${port}` in its launch, give a `versions` range that parses when it starts with a comparator,
 * and have an `id` equal to its file name.
 */
export async function checkAll(options: CheckOptions): Promise<CheckReport> {
  const dir = join(options.repoRoot, 'recipes');
  const files = await listRecipeFiles(dir);
  if (files === null) return { ok: true, checked: 0, errors: [] };
  const errors: string[] = [];
  for (const name of files) errors.push(...(await checkFile(dir, name)));
  return { ok: errors.length === 0, checked: files.length, errors };
}
