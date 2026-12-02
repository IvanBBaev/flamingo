import { assert, eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-02-set-in',
  title: 'Immutable nested update with structural sharing',
  category: 'objects',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['setIn'],
  signature:
    'export function setIn(root: unknown, path: readonly (string | number)[], value: unknown): unknown;',
  prompt: `Implement \`setIn(root, path, value)\`, which returns a copy of \`root\` with \`value\`
stored at \`path\`, without changing \`root\` or anything reachable from it.

- \`path\` is a list of steps. A string step is an object key; a number step is an array
  index (a non-negative integer).
- An empty \`path\` returns \`value\` itself.
- Every container on the path from the root to the parent of the new value is replaced by a
  shallow copy: an array is copied into a new array, any other object into a new plain object
  holding its own enumerable string-keyed properties. The copy of each container then gets
  its one changed property. Everything not on the path keeps its original reference
  (structural sharing), so unchanged siblings in the result are \`===\` to the ones in
  \`root\`.
- When a container on the path is missing (the current value is \`undefined\`, or the key is
  not present), a new one is created: an empty array if the next step is a number, otherwise
  an empty plain object.
- When the current value on the path is anything else that is not an object (\`null\`, a
  number, a string, a boolean), throw an \`Error\`. A number step applied to a non-array
  object, or a string step applied to an array, also throws an \`Error\`.
- Setting an array index equal to the array's length appends; larger indexes are never
  used.`,
};

type SetIn = (root: unknown, path: readonly (string | number)[], value: unknown) => unknown;

export async function check(mod: CandidateModule): Promise<void> {
  const setIn = fn<SetIn>(mod, 'setIn');
  const makeState = () => ({
    user: { name: 'Ada', roles: ['admin', 'dev'], address: { city: 'Sofia', zip: '1000' } },
    settings: { theme: 'dark' },
    items: [{ id: 1 }, { id: 2 }],
  });
  const state = makeState();
  const next = setIn(state, ['user', 'address', 'city'], 'Plovdiv') as ReturnType<typeof makeState>;
  eq(state, makeState(), 'input is not mutated');
  eq(next.user.address, { city: 'Plovdiv', zip: '1000' }, 'value set');
  assert.ok(next !== state, 'root copied');
  assert.ok(next.user !== state.user, 'path object copied');
  assert.ok(next.user.address !== state.user.address, 'parent copied');
  assert.ok(next.settings === state.settings, 'sibling shared');
  assert.ok(next.user.roles === state.user.roles, 'nested sibling shared');
  assert.ok(next.items === state.items, 'untouched array shared');

  const withItem = setIn(state, ['items', 1, 'id'], 20) as ReturnType<typeof makeState>;
  eq(state, makeState(), 'input is not mutated by array path');
  assert.ok(Array.isArray(withItem.items), 'array stays an array');
  eq(withItem.items, [{ id: 1 }, { id: 20 }], 'array element updated');
  assert.ok(withItem.items[0] === state.items[0], 'other array element shared');

  eq(
    setIn(state, ['user', 'roles', 2], 'ops'),
    {
      ...makeState(),
      user: { ...makeState().user, roles: ['admin', 'dev', 'ops'] },
    },
    'append',
  );
  eq(setIn({}, ['a', 0, 'b'], 1), { a: [{ b: 1 }] }, 'creates array then object');
  eq(
    setIn({ a: undefined }, ['a', 'x'], 1),
    { a: { x: 1 } },
    'undefined is replaced by a container',
  );
  eq(setIn(undefined, ['k'], 'v'), { k: 'v' }, 'undefined root');
  eq(setIn([], [0], 'x'), ['x'], 'array root');
  eq(setIn(state, [], 42), 42, 'empty path');
  eq(state, makeState(), 'input is never mutated');

  await throwsErr(() => setIn({ a: null }, ['a', 'b'], 1), 'step into null');
  await throwsErr(() => setIn({ a: 5 }, ['a', 'b'], 1), 'step into number');
  await throwsErr(() => setIn({ a: 'text' }, ['a', 0], 1), 'step into string');
  await throwsErr(() => setIn({ a: {} }, ['a', 0], 1), 'number step on an object');
  await throwsErr(() => setIn({ a: [] }, ['a', 'x'], 1), 'string step on an array');
}
