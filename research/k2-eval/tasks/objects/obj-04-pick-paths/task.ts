import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-04-pick-paths',
  title: 'Pick nested fields by dotted paths',
  category: 'objects',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['pickPaths'],
  signature:
    'export function pickPaths(input: Record<string, unknown>, paths: readonly string[]): Record<string, unknown>;',
  prompt: `Implement \`pickPaths(input, paths)\`, which builds a new object holding only the
fields named by dotted paths such as \`'user.address.city'\`.

- Each path is split on \`.\` into keys. A path is present when every key exists as an own
  property of the current value and every value before the last is a non-null object (arrays
  included). An own property whose value is \`undefined\` counts as present.
- For each present path, the result gets the same nesting: intermediate levels are new plain
  objects (\`{}\`) created by \`pickPaths\` and shared between paths with the same prefix, and
  the final value is stored as is (same reference, not cloned).
- Paths that are not present are skipped entirely: they add no keys and no empty
  intermediate objects.
- No path in \`paths\` is a prefix of another (you never get both \`a\` and \`a.b\`).
- The input is not modified. \`pickPaths(input, [])\` returns \`{}\`.`,
};

type Pick = (input: Record<string, unknown>, paths: readonly string[]) => Record<string, unknown>;

export function check(mod: CandidateModule): void {
  const pick = fn<Pick>(mod, 'pickPaths');
  const tags = ['a', 'b'];
  const input = {
    id: 7,
    user: { name: 'Ada', email: 'ada@example.test', address: { city: 'Sofia', zip: null }, tags },
    list: [{ v: 1 }, { v: 2 }],
    blank: undefined,
    zero: 0,
  };
  const snapshot = JSON.stringify(input);
  const out = pick(input, ['id', 'user.name', 'user.address.city', 'user.tags', 'list.1.v']);
  eq(
    out,
    { id: 7, user: { name: 'Ada', address: { city: 'Sofia' }, tags }, list: { 1: { v: 2 } } },
    'picked',
  );
  assert.ok((out['user'] as { tags: unknown }).tags === tags, 'value kept by reference');
  eq(JSON.stringify(input), snapshot, 'input unchanged');
  eq(
    pick(input, ['user.phone', 'nope.deep', 'id.x', 'user.address.zip.code', 'zero']),
    { zero: 0 },
    'missing paths skipped',
  );
  eq(
    pick(input, ['user.address.zip', 'blank']),
    { user: { address: { zip: null } }, blank: undefined },
    'null and undefined values',
  );
  eq(pick(input, ['user.toString', 'constructor']), {}, 'inherited properties are not present');
  eq(pick(input, []), {}, 'no paths');
}
