import { assert, eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-10-unflatten',
  title: 'Rebuild nested objects and arrays from dotted keys',
  category: 'objects',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['unflatten'],
  signature: 'export function unflatten(flat: Record<string, unknown>): Record<string, unknown>;',
  prompt: `Implement \`unflatten(flat)\`, which rebuilds a nested structure from a single-level
object whose keys are dotted paths, such as \`{ 'user.tags.0': 'a', 'user.name': 'Ada' }\` →
\`{ user: { tags: ['a'], name: 'Ada' } }\`.

Keys: each key of \`flat\` (own enumerable string keys, in \`Object.keys\` order) is split into
segments at every \`.\` that is not escaped. A backslash escapes the next character:
\`\\.\` is a literal dot inside a segment and \`\\\\\` is a literal backslash. A backslash
followed by any other character, a trailing backslash, or an empty segment (as in \`''\`,
\`'a..b'\`, \`'.a'\` or \`'a.'\`) throws an \`Error\`.

Building: the result root is always a plain object. Walk the segments of each key, creating
containers on demand. When a container must be created for the next segment, it is an array
if that segment is a canonical array index (\`0\`, or a non-zero digit followed by digits,
such as \`12\`; \`01\` and \`-1\` are not canonical), otherwise a plain object. An existing
array accepts only canonical index segments (any other segment throws an \`Error\`); an
existing plain object accepts any segment as a key. The value of each key of \`flat\` is
stored at the last segment as is (same reference); it is always a leaf, even if it is an
object or an array.

Throw an \`Error\` when two keys conflict: a key that needs to go through a position that
already holds a leaf, or a key that would store its value where a container (or another
value) already is. In either order, \`{ a: 1, 'a.b': 2 }\` and \`{ 'a.b': 2, a: 1 }\` both throw.

Arrays may be filled in any order, but when all keys are processed every array must be
dense: if any index below an array's length was never set, throw an \`Error\`.`,
};

type Unflatten = (flat: Record<string, unknown>) => Record<string, unknown>;

export async function check(mod: CandidateModule): Promise<void> {
  const unflatten = fn<Unflatten>(mod, 'unflatten');
  const leaf = { kept: true };
  const out = unflatten({
    'user.name': 'Ada',
    'user.tags.1': 'b',
    'user.tags.0': 'a',
    'servers.0.host': 'h0',
    'servers.0.ports.0': 80,
    'servers.1.host': 'h1',
    meta: leaf,
    'version\\.major': 2,
    'path\\\\name.x': 'bs',
  });
  eq(
    out,
    {
      user: { name: 'Ada', tags: ['a', 'b'] },
      servers: [{ host: 'h0', ports: [80] }, { host: 'h1' }],
      meta: { kept: true },
      'version.major': 2,
      'path\\name': { x: 'bs' },
    },
    'rebuilt',
  );
  assert.ok(out['meta'] === leaf, 'leaf stored by reference');
  eq(
    unflatten({ 'v.01': 1, 'v.2': 2 }),
    { v: { '01': 1, '2': 2 } },
    'non-canonical index makes an object',
  );
  eq(unflatten({ 'o.x': 1, 'o.0': 2 }), { o: { x: 1, '0': 2 } }, 'objects accept index-like keys');
  eq(unflatten({ '0': 'root' }), { '0': 'root' }, 'root is always an object');
  eq(unflatten({ 'a.-1': 1 }), { a: { '-1': 1 } }, 'negative is not an index');
  eq(unflatten({}), {}, 'empty');
  eq(unflatten({ 'list.0': [], 'n.0.0': null }), { list: [[]], n: [[null]] }, 'nested arrays');
  const conflicts: Record<string, unknown>[] = [
    { a: 1, 'a.b': 2 },
    { 'a.b': 2, a: 1 },
    { 'a.0': 1, 'a.x': 2 },
    { 'a.0': 1, 'a.2': 3 },
    { 'a.1': 1 },
    { 'a..b': 1 },
    { '.a': 1 },
    { 'a.': 1 },
    { '': 1 },
    { 'a\\b': 1 },
    { 'a\\': 1 },
    { 'm.0.x': 1, 'm.0': 2 },
  ];
  for (const flat of conflicts) {
    await throwsErr(() => unflatten(flat), `rejects ${JSON.stringify(flat)}`);
  }
}
