import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-03-flatten-keys',
  title: 'Flatten nested objects into dotted keys',
  category: 'objects',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['flattenKeys'],
  signature:
    'export function flattenKeys(input: Record<string, unknown>): Record<string, unknown>;',
  prompt: `Implement \`flattenKeys(input)\`, which turns nested plain objects into a single-level
plain object whose keys are the dot-joined key paths.

- A plain object is a non-null object whose prototype is \`Object.prototype\` or \`null\`.
  Only own enumerable string keys are visited.
- A plain object with at least one key is descended into. Everything else is a leaf and is
  stored under its dotted path as is (same reference): primitives, \`null\`, \`undefined\`,
  arrays (not descended into), dates, class instances and other non-plain objects.
- An empty nested plain object is also a leaf: it is stored under its path as an empty object,
  so \`{ a: { b: {} } }\` gives \`{ 'a.b': {} }\`.
- Keys are joined with \`.\` as they are, without escaping.
- \`flattenKeys({})\` returns \`{}\`. The input is not modified. The result is a new plain
  object (prototype \`Object.prototype\`).`,
};

type Flatten = (input: Record<string, unknown>) => Record<string, unknown>;

class Point {
  readonly x: number;
  readonly y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

export function check(mod: CandidateModule): void {
  const flatten = fn<Flatten>(mod, 'flattenKeys');
  const list = [1, { nested: true }];
  const when = new Date(0);
  const point = new Point(1, 2);
  const input = {
    name: 'x',
    db: { host: 'h', port: 5432, pool: { min: 1, max: 4 } },
    list,
    when,
    point,
    none: null,
    missing: undefined,
    empty: {},
    deep: { leafless: {} },
  };
  const out = flatten(input);
  eq(
    out,
    {
      name: 'x',
      'db.host': 'h',
      'db.port': 5432,
      'db.pool.min': 1,
      'db.pool.max': 4,
      list,
      when,
      point,
      none: null,
      missing: undefined,
      empty: {},
      'deep.leafless': {},
    },
    'flattened',
  );
  assert.ok(out['list'] === list, 'array kept by reference');
  assert.ok(out['point'] === point, 'instance kept by reference');
  eq(Object.getPrototypeOf(out), Object.prototype, 'result prototype');
  eq(input.db, { host: 'h', port: 5432, pool: { min: 1, max: 4 } }, 'input unchanged');
  eq(flatten({}), {}, 'empty input');
  const bare = Object.create(null) as Record<string, unknown>;
  bare['k'] = 1;
  eq(flatten({ bare }), { 'bare.k': 1 }, 'null-prototype object is plain');
  eq(flatten({ 'a.b': { c: 1 } }), { 'a.b.c': 1 }, 'dots are not escaped');
}
