import { eq, fn, randInt, rng, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-04-build-order',
  title: 'Deterministic package build order',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['buildOrder'],
  signature:
    'export function buildOrder(deps: Readonly<Record<string, readonly string[]>>): string[];',
  prompt: `Implement \`buildOrder(deps)\` for a monorepo build tool. \`deps[name]\` lists the
packages that \`name\` depends on; each of them must be built before \`name\`.

- The set of packages is every key of \`deps\` plus every name that appears in any list (a
  package that only appears as a dependency has no dependencies itself). A list may repeat
  a name.
- Build one package at a time. A package is ready when all of its dependencies have been
  built. At every step, build the ready package whose name is smallest in code-unit order
  (\`a < b\`), considering all ready packages at that moment, including ones that became
  ready in the previous step.
- Return the names in build order.
- If some packages can never become ready (a dependency cycle, including a package that
  depends on itself), throw an \`Error\` whose message contains the word \`cycle\`.`,
};

type BuildOrder = (deps: Readonly<Record<string, readonly string[]>>) => string[];

function oracle(deps: Readonly<Record<string, readonly string[]>>): string[] {
  const names = new Set<string>();
  for (const [k, list] of Object.entries(deps)) {
    names.add(k);
    for (const d of list) names.add(d);
  }
  const done = new Set<string>();
  const out: string[] = [];
  while (out.length < names.size) {
    const ready = [...names]
      .filter((n) => !done.has(n) && (deps[n] ?? []).every((d) => done.has(d)))
      .sort();
    const pick = ready[0];
    if (pick === undefined) throw new Error('oracle: cycle');
    done.add(pick);
    out.push(pick);
  }
  return out;
}

export async function check(mod: CandidateModule): Promise<void> {
  const buildOrder = fn<BuildOrder>(mod, 'buildOrder');
  eq(buildOrder({ b: [], c: [], a: ['b'] }), ['b', 'a', 'c'], 'newly ready package competes');
  eq(
    buildOrder({ app: ['ui', 'core'], ui: ['core', 'core'], cli: ['core'] }),
    ['core', 'cli', 'ui', 'app'],
    'dependency-only package and repeats',
  );
  eq(buildOrder({ Zed: [], alpha: [] }), ['Zed', 'alpha'], 'code-unit order');
  eq(buildOrder({}), [], 'empty');
  await throwsErr(() => buildOrder({ a: ['b'], b: ['c'], c: ['a'] }), 'cycle', /cycle/i);
  await throwsErr(() => buildOrder({ ok: [], self: ['self'] }), 'self dependency', /cycle/i);
  const next = rng(4040);
  for (let round = 0; round < 30; round += 1) {
    const n = randInt(next, 1, 14);
    const deps: Record<string, string[]> = {};
    for (let i = 0; i < n; i += 1) {
      const list: string[] = [];
      for (let j = 0; j < i; j += 1) if (randInt(next, 0, 3) === 0) list.push(`p${j}`);
      if (randInt(next, 0, 4) !== 0) deps[`p${i}`] = list;
    }
    eq(buildOrder(deps), oracle(deps), `random graph ${round}`);
  }
}
