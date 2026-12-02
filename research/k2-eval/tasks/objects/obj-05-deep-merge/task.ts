import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-05-deep-merge',
  title: 'Deep merge of configuration objects',
  category: 'objects',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['deepMerge'],
  signature:
    'export function deepMerge(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown>;',
  prompt: `Implement \`deepMerge(base, override)\`, which merges two plain configuration objects
into a new one. Neither input, nor anything reachable from them, may be modified.

A plain object is a non-null object whose prototype is \`Object.prototype\` or \`null\`. Only
own enumerable string keys are read.

The result is a new plain object (prototype \`Object.prototype\`). It starts with every key of
\`base\` and its value. Then, for each key of \`override\` in order:

- If the override value is \`undefined\`, the key is ignored (the base value, if any, stays;
  a key that exists only in \`override\` is not added).
- If both the base value and the override value are plain objects, the result holds
  \`deepMerge(baseValue, overrideValue)\`, a new object built by these same rules.
- Otherwise the override value replaces the base value as is (same reference). This covers
  \`null\`, primitives, arrays (they are never merged element by element), dates, class
  instances and other non-plain objects, and a plain object replacing a non-plain value.

Values that are not merged keep their original reference.`,
};

type Merge = (
  base: Record<string, unknown>,
  override: Record<string, unknown>,
) => Record<string, unknown>;

class Endpoint {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
}

export function check(mod: CandidateModule): void {
  const merge = fn<Merge>(mod, 'deepMerge');
  const makeBase = () => ({
    name: 'svc',
    retries: 3,
    db: { host: 'localhost', port: 5432, pool: { min: 1, max: 5 } },
    tags: ['a', 'b'],
    timeout: 30,
    proxy: { host: 'p' },
    extra: { keep: true },
  });
  const base = makeBase();
  const endpoint = new Endpoint('https://example.test');
  const override = {
    retries: undefined,
    db: { port: 6543, pool: { max: 10 }, ssl: true },
    tags: ['c'],
    timeout: null,
    proxy: 'none',
    endpoint,
    added: undefined,
  };
  const out = merge(base, override);
  eq(
    out,
    {
      name: 'svc',
      retries: 3,
      db: { host: 'localhost', port: 6543, pool: { min: 1, max: 10 }, ssl: true },
      tags: ['c'],
      timeout: null,
      proxy: 'none',
      extra: { keep: true },
      endpoint,
    },
    'merged',
  );
  eq('added' in out, false, 'undefined-only key is not added');
  eq(base, makeBase(), 'base unchanged');
  eq(override.db, { port: 6543, pool: { max: 10 }, ssl: true }, 'override unchanged');
  assert.ok(out['tags'] === override.tags, 'array replaced by reference');
  assert.ok(out['endpoint'] === endpoint, 'instance kept by reference');
  assert.ok(out['extra'] === base.extra, 'unmerged base value keeps its reference');
  assert.ok(out['db'] !== base.db && out['db'] !== override.db, 'merged object is new');
  eq(Object.getPrototypeOf(out), Object.prototype, 'result prototype');

  const when = new Date(1000);
  const replaced = merge({ when: new Date(0), list: { 0: 'x' } }, { when, list: ['y'] });
  assert.ok(replaced['when'] === when, 'date replaced');
  eq(replaced['list'], ['y'], 'array replaces plain object');
  eq(merge({ a: [1, 2] }, { a: { 0: 9 } }), { a: { 0: 9 } }, 'plain object replaces array');
  const bare = Object.create(null) as Record<string, unknown>;
  bare['y'] = 2;
  eq(merge({ o: { x: 1 } }, { o: bare }), { o: { x: 1, y: 2 } }, 'null-prototype object merges');
  eq(merge({}, {}), {}, 'empty');
}
