import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BALLAST_RECIPE_FILE, ballastRecipeCandidates } from './tools.ts';

describe('ballastRecipeCandidates', () => {
  const root = '/repo';

  it('finds recipes/ from the bundle at dist/memfit.mjs', () => {
    const bundle = pathToFileURL(join(root, 'dist', 'memfit.mjs')).href;
    expect(ballastRecipeCandidates(undefined, bundle)).toContain(
      join(root, 'recipes', BALLAST_RECIPE_FILE),
    );
  });

  it('finds recipes/ from the source file', () => {
    const source = pathToFileURL(join(root, 'packages/bench/src/phases/cache/tools.ts')).href;
    expect(ballastRecipeCandidates(undefined, source)).toContain(
      join(root, 'recipes', BALLAST_RECIPE_FILE),
    );
  });

  it('looks beside --recipe first', () => {
    const bundle = pathToFileURL(join(root, 'dist', 'memfit.mjs')).href;
    expect(ballastRecipeCandidates('/elsewhere/my.json', bundle)[0]).toBe(
      join('/elsewhere', BALLAST_RECIPE_FILE),
    );
  });
});
