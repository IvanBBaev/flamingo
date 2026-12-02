import type { Recipe } from '@memfit/contracts';

/** The only placeholders a recipe may use (ADR 0008 §4). */
export const PLACEHOLDERS = ['model', 'port', 'ctx', 'capMib', 'threads'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** Values substituted into a recipe's launch argv and env. */
export type RecipeValues = {
  /** Path of the model file (or directory, for engines that import models first). */
  model: string;
  port: number;
  ctx: number;
  /** Engine memory knob in MiB; required only by recipes that use `${capMib}`. */
  capMib?: number;
  /** CPU threads; required only by recipes that use `${threads}`. */
  threads?: number;
};

/** A launch argv and environment with every placeholder replaced. */
export type ExpandedLaunch = { argv: string[]; env: Record<string, string> };

/** Raised for a recipe that cannot be expanded or launched. */
export class RecipeError extends Error {
  override readonly name = 'RecipeError';
}

const TOKEN = /\$\{([^}]*)\}/g;

function isPlaceholder(name: string): name is Placeholder {
  return (PLACEHOLDERS as readonly string[]).includes(name);
}

/** Every `${…}` name in a string, known or not, in order of appearance. */
export function placeholderNames(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((match) => match[1] ?? '');
}

/** The placeholders a recipe's launch argv and env use, so a caller knows which values it needs. */
export function usedPlaceholders(recipe: Recipe): Placeholder[] {
  const texts = [...recipe.launch.argv, ...Object.values(recipe.launch.env ?? {})];
  const used = new Set(texts.flatMap(placeholderNames));
  return PLACEHOLDERS.filter((name) => used.has(name));
}

function valueOf(values: RecipeValues, name: Placeholder): string {
  const value = values[name];
  if (value === undefined) {
    throw new RecipeError(`placeholder \${${name}} is used but no ${name} value was given`);
  }
  if (typeof value === 'number' && !(Number.isInteger(value) && value >= 0)) {
    throw new RecipeError(`${name} must be a non-negative integer, got ${value}`);
  }
  if (typeof value === 'string' && value === '') {
    throw new RecipeError(`${name} must not be empty`);
  }
  return String(value);
}

function expandText(text: string, values: RecipeValues): string {
  return text.replace(TOKEN, (_token, name: string) => {
    if (!isPlaceholder(name)) throw new RecipeError(`unknown placeholder \${${name}}`);
    return valueOf(values, name);
  });
}

/**
 * Replaces the placeholders in a recipe's launch argv and env. Pure: the result depends only
 * on the arguments, and nothing is read from or written to the environment.
 */
export function expandRecipe(recipe: Recipe, values: RecipeValues): ExpandedLaunch {
  const argv = recipe.launch.argv.map((element) => expandText(element, values));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(recipe.launch.env ?? {})) {
    env[key] = expandText(value, values);
  }
  return { argv, env };
}
