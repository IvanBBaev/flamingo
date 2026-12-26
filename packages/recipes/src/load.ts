import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { recipeSchema, type Recipe } from '@memfit/contracts';
import { PLACEHOLDERS, RecipeError, placeholderNames, usedPlaceholders } from './expand.ts';
import { isVersionRange, parseVersionRange } from './versions.ts';

function issuePath(path: readonly PropertyKey[]): string {
  return path.length === 0 ? '(root)' : path.map(String).join('.');
}

/** Without these an engine would load another model or answer on a port memfit does not ask. */
const REQUIRED_PLACEHOLDERS = ['model', 'port'] as const;

/**
 * Problems zod cannot see: unknown or missing placeholders, a version pattern without one group and a
 * `versions` value that starts with a comparator but does not parse as a range.
 */
function semanticErrors(recipe: Recipe): string[] {
  const errors: string[] = [];
  const launchTexts: [string, string][] = [
    ...recipe.launch.argv.map((text, index): [string, string] => [`launch.argv.${index}`, text]),
    ...Object.entries(recipe.launch.env ?? {}).map(([key, text]): [string, string] => [
      `launch.env.${key}`,
      text,
    ]),
  ];
  for (const [where, text] of launchTexts) {
    for (const name of placeholderNames(text)) {
      if (!(PLACEHOLDERS as readonly string[]).includes(name)) {
        errors.push(`${where}: unknown placeholder \${${name}}`);
      }
    }
  }
  const used = usedPlaceholders(recipe);
  for (const name of REQUIRED_PLACEHOLDERS) {
    if (!used.includes(name)) errors.push(`launch: must use the placeholder \${${name}}`);
  }
  recipe.versionProbe.argv.forEach((text, index) => {
    if (placeholderNames(text).length > 0) {
      errors.push(`versionProbe.argv.${index}: placeholders are not allowed in a version probe`);
    }
  });
  try {
    const groups = new RegExp(`${recipe.versionProbe.pattern}|`).exec('')?.length ?? 1;
    if (groups - 1 !== 1) {
      errors.push(`versionProbe.pattern: needs exactly one capture group, has ${groups - 1}`);
    }
  } catch (error) {
    errors.push(`versionProbe.pattern: invalid regular expression (${(error as Error).message})`);
  }
  if (isVersionRange(recipe.versions)) {
    const range = parseVersionRange(recipe.versions);
    if (!range.ok) errors.push(`versions: ${range.error}`);
  }
  return errors;
}

/**
 * Validates a parsed JSON value as a recipe. Returns the recipe, or every problem found as one
 * line each (schema issues first, then placeholder and pattern problems).
 */
export function validateRecipe(
  value: unknown,
): { ok: true; recipe: Recipe } | { ok: false; errors: string[] } {
  const parsed = recipeSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issuePath(issue.path)}: ${issue.message}`),
    };
  }
  const errors = semanticErrors(parsed.data);
  return errors.length === 0 ? { ok: true, recipe: parsed.data } : { ok: false, errors };
}

/** Reads and validates `recipes/<id>.json`. The `id` must match the file name. */
export async function loadRecipe(path: string): Promise<Recipe> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new RecipeError(`${path}: cannot read recipe (${(error as Error).message})`);
  }
  const result = validateRecipe(value);
  if (!result.ok) throw new RecipeError(`${path}: ${result.errors.join('; ')}`);
  const expectedId = basename(path).replace(/\.json$/, '');
  if (result.recipe.id !== expectedId) {
    throw new RecipeError(`${path}: id "${result.recipe.id}" does not match the file name`);
  }
  return result.recipe;
}
