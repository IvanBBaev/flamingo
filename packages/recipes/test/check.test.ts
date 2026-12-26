import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAll, loadRecipe } from '../src/index.ts';
import { REPO_ROOT, RECIPE_IDS } from './helpers.ts';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function baseRecipe(): Promise<Record<string, unknown>> {
  const text = await readFile(join(REPO_ROOT, 'recipes', 'llama-cpp-brew.json'), 'utf8');
  return JSON.parse(text) as Record<string, unknown>;
}

/** A throwaway repo root whose recipes/ holds the given files. */
async function repoWith(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'memfit-recipes-'));
  temps.push(root);
  await mkdir(join(root, 'recipes'));
  for (const [name, value] of Object.entries(files)) {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    await writeFile(join(root, 'recipes', name), text);
  }
  return root;
}

async function checkOne(mutate: (recipe: Record<string, unknown>) => void) {
  const recipe = await baseRecipe();
  mutate(recipe);
  return checkAll({ repoRoot: await repoWith({ 'llama-cpp-brew.json': recipe }) });
}

function launchOf(recipe: Record<string, unknown>): { argv: string[]; env?: object } {
  return recipe.launch as { argv: string[]; env?: object };
}

describe('checkAll on the repository', () => {
  it('accepts all five recipes', async () => {
    const report = await checkAll({ repoRoot: REPO_ROOT });
    expect(report.errors).toEqual([]);
    expect(report).toEqual({ ok: true, checked: 5, errors: [] });
  });

  it('loads each recipe by path', async () => {
    for (const id of RECIPE_IDS) {
      const recipe = await loadRecipe(join(REPO_ROOT, 'recipes', `${id}.json`));
      expect(recipe.id).toBe(id);
      expect(recipe.source.length).toBeGreaterThan(0);
    }
  });
});

describe('checkAll rejections (AC1)', () => {
  it('rejects an unknown top-level key', async () => {
    const report = await checkOne((recipe) => {
      recipe.shell = 'bash';
    });
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/recipes\/llama-cpp-brew\.json: .*shell/);
  });

  it('rejects an unknown nested key', async () => {
    const report = await checkOne((recipe) => {
      (recipe.health as Record<string, unknown>).retries = 3;
    });
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/retries/);
  });

  it.each([
    ['$( in launch argv', (r: Record<string, unknown>) => launchOf(r).argv.push('$(whoami)')],
    ['backtick in launch argv', (r: Record<string, unknown>) => launchOf(r).argv.push('`id`')],
    [
      '$( in version probe argv',
      (r: Record<string, unknown>) =>
        (r.versionProbe as { argv: string[] }).argv.push('--x=$(uname)'),
    ],
    [
      'backtick in launch env',
      (r: Record<string, unknown>) => {
        launchOf(r).env = { EVIL: 'a`b`' };
      },
    ],
  ])('rejects %s', async (_label, mutate) => {
    const report = await checkOne(mutate);
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/command substitution/);
  });

  it('rejects an unknown placeholder', async () => {
    const report = await checkOne((recipe) => launchOf(recipe).argv.push('${home}'));
    expect(report.errors.join('\n')).toMatch(/unknown placeholder \$\{home\}/);
  });

  it.each(['model', 'port'])('P0-52 AC2: rejects a launch without ${%s}', async (name) => {
    const report = await checkOne((recipe) => {
      const launch = launchOf(recipe);
      launch.argv = launch.argv.map((arg) => (arg === `\${${name}}` ? '1' : arg));
    });
    expect(report).toEqual({
      ok: false,
      checked: 1,
      errors: [`recipes/llama-cpp-brew.json: launch: must use the placeholder \${${name}}`],
    });
  });

  it('P0-52: accepts a required placeholder that only the launch env uses', async () => {
    const report = await checkOne((recipe) => {
      const launch = launchOf(recipe);
      launch.argv = launch.argv.map((arg) => (arg === '${port}' ? '1' : arg));
      launch.env = { ENGINE_PORT: '${port}' };
    });
    expect(report.errors).toEqual([]);
  });

  it('rejects a version pattern without exactly one capture group', async () => {
    const report = await checkOne((recipe) => {
      (recipe.versionProbe as { pattern: string }).pattern = 'version: \\S+';
    });
    expect(report.errors.join('\n')).toMatch(/exactly one capture group/);
  });

  it.each([
    '>=1.2',
    '>=1.2.0 <x',
    '>= 1.2.0',
    '>=1.2.0  <1.3.0',
    '>=1.2.0 ',
    ' >=1.2.0',
    '=>1.0.0',
    '>=01.2.0',
  ])('P0-30 AC2: rejects the malformed range %j', async (versions) => {
    const report = await checkOne((recipe) => {
      recipe.versions = versions;
    });
    expect(report.ok).toBe(false);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(
      /^recipes\/llama-cpp-brew\.json: versions: .*is not a version range/,
    );
  });

  it('P0-30: accepts a description and a well-formed range', async () => {
    for (const versions of ['head of PR 33248', '>=1.2.0 <1.3.0', '=0.0.0', '>0.1.0 <=2.0.0'])
      expect(
        await checkOne((recipe) => {
          recipe.versions = versions;
        }),
      ).toMatchObject({ ok: true });
  });

  it('rejects an id that does not match the file name', async () => {
    const report = await checkOne((recipe) => {
      recipe.id = 'other-id';
    });
    expect(report.errors.join('\n')).toMatch(/does not match the file name/);
  });

  it('rejects invalid JSON and counts every file', async () => {
    const recipe = await baseRecipe();
    const report = await checkAll({
      repoRoot: await repoWith({ 'llama-cpp-brew.json': recipe, 'broken.json': '{' }),
    });
    expect(report.checked).toBe(2);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/^recipes\/broken\.json: not valid JSON/);
  });

  it('reports nothing to check without a recipes directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'memfit-recipes-'));
    temps.push(root);
    expect(await checkAll({ repoRoot: root })).toEqual({ ok: true, checked: 0, errors: [] });
  });

  it('makes loadRecipe throw for a rejected recipe', async () => {
    const recipe = await baseRecipe();
    launchOf(recipe).argv.push('$(id)');
    const root = await repoWith({ 'llama-cpp-brew.json': recipe });
    await expect(loadRecipe(join(root, 'recipes', 'llama-cpp-brew.json'))).rejects.toThrow(
      /command substitution/,
    );
  });
});
