import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import { expandRecipe, loadRecipe, usedPlaceholders, type RecipeValues } from '../src/index.ts';
import { REPO_ROOT, RECIPE_IDS } from './helpers.ts';

const VALUES: RecipeValues = {
  model: '/models/Qwen3-30B-A3B-Q4_K_M.gguf',
  port: 18080,
  ctx: 32768,
  capMib: 6144,
  threads: 8,
};

const load = (id: string): Promise<Recipe> => loadRecipe(join(REPO_ROOT, 'recipes', `${id}.json`));

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe('expandRecipe (AC2)', () => {
  it.each(RECIPE_IDS)('expands %s', async (id) => {
    const recipe = await load(id);
    expect({
      uses: usedPlaceholders(recipe),
      ...expandRecipe(recipe, VALUES),
    }).toMatchSnapshot();
  });

  it.each(RECIPE_IDS.filter((id) => id.startsWith('llama-cpp-')))(
    'P0-52 AC1: %s reserves no prompt cache and no context checkpoints',
    async (id) => {
      const { argv } = expandRecipe(await load(id), VALUES);
      for (const flag of ['--cache-ram', '--ctx-checkpoints']) {
        expect(argv.filter((arg) => arg === flag)).toHaveLength(1);
        expect(argv[argv.indexOf(flag) + 1]).toBe('0');
      }
    },
  );

  it('is pure: same output for the same input, input untouched, environment ignored', async () => {
    const recipe = deepFreeze(await load('colibri-metal'));
    const before = structuredClone(recipe);
    const first = expandRecipe(recipe, VALUES);
    process.env.MEMFIT_EXPAND_PROBE = 'changed';
    const second = expandRecipe(recipe, VALUES);
    delete process.env.MEMFIT_EXPAND_PROBE;
    expect(second).toEqual(first);
    expect(recipe).toEqual(before);
    expect(Object.keys(first.env)).toEqual(['COLI_METAL']);
    first.argv.push('mutated');
    expect(expandRecipe(recipe, VALUES).argv).not.toContain('mutated');
  });

  it('keeps each value one argv element, with no word splitting', async () => {
    const recipe = await load('llama-cpp-brew');
    const { argv } = expandRecipe(recipe, { ...VALUES, model: '/my models/a b.gguf' });
    expect(argv).toContain('/my models/a b.gguf');
    expect(argv).toHaveLength(recipe.launch.argv.length);
  });

  it('expands several placeholders in one element and in env', () => {
    const recipe = {
      launch: {
        argv: ['engine', '--listen=127.0.0.1:${port}', '${ctx}x${threads}'],
        env: { CAP: '${capMib}' },
      },
    } as unknown as Recipe;
    expect(expandRecipe(recipe, VALUES)).toEqual({
      argv: ['engine', '--listen=127.0.0.1:18080', '32768x8'],
      env: { CAP: '6144' },
    });
  });

  it('rejects an unknown placeholder', () => {
    const recipe = { launch: { argv: ['engine', '${home}'] } } as unknown as Recipe;
    expect(() => expandRecipe(recipe, VALUES)).toThrow(/unknown placeholder \$\{home\}/);
  });

  it('rejects a used placeholder without a value', async () => {
    const recipe = await load('llama-cpp-master');
    const { capMib: _capMib, ...withoutCap } = VALUES;
    expect(() => expandRecipe(recipe, withoutCap)).toThrow(/\$\{capMib\} is used but no capMib/);
  });

  it('does not need values a recipe does not use', async () => {
    const recipe = await load('llama-cpp-brew');
    expect(usedPlaceholders(recipe)).toEqual(['model', 'port', 'ctx']);
    expect(() => expandRecipe(recipe, { model: 'm.gguf', port: 1, ctx: 2 })).not.toThrow();
  });

  it('rejects numbers that are not non-negative integers', async () => {
    const recipe = await load('llama-cpp-brew');
    expect(() => expandRecipe(recipe, { ...VALUES, port: 80.5 })).toThrow(/port/);
    expect(() => expandRecipe(recipe, { ...VALUES, ctx: -1 })).toThrow(/ctx/);
  });
});
