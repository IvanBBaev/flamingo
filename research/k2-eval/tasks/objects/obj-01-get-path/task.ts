import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-01-get-path',
  title: 'Read a value by path',
  category: 'objects',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['getPath'],
  signature: 'export function getPath(value: unknown, path: string): unknown;',
  prompt: `Implement \`getPath(value, path)\`, which reads a nested value such as
\`getPath(config, 'servers[1].ports[0]')\`.

Path syntax: a sequence of steps. A key step is one or more characters other than \`.\`,
\`[\` and \`]\`; every key step except the first must be preceded by \`.\`. An index step is
\`[\` followed by one or more decimal digits and \`]\`; it is written directly after the
previous step (or at the very start) with no dot. Examples: \`a\`, \`a.b\`, \`a[0]\`,
\`a[0][1].b\`, \`[2].name\`. The empty string is a valid path with no steps and returns
\`value\` itself. Any other path (\`a..b\`, \`.a\`, \`a.\`, \`a[x]\`, \`a[\`, \`a.[0]\`, \`a]\`)
throws an \`Error\`.

Lookup: start at \`value\` and apply each step. A key step reads the property with that name;
an index step reads the property named by the digits (\`[01]\` reads \`'01'\`, so it is
the same as the key \`01\`). A step succeeds only when the current value is a non-null
object (arrays included) and has the property as an own property. If any step fails, return
\`undefined\`. Otherwise return the final value exactly as stored, including falsy values
such as \`0\`, \`''\`, \`false\` and \`null\`.`,
};

type GetPath = (value: unknown, path: string) => unknown;

export async function check(mod: CandidateModule): Promise<void> {
  const getPath = fn<GetPath>(mod, 'getPath');
  const shared = { deep: true };
  const data = {
    servers: [
      { host: 'a', ports: [80, 443] },
      { host: 'b', ports: [0], meta: shared },
    ],
    flags: { on: true, off: false, none: null, empty: '', zero: 0 },
    '01': 'odd key',
    list: [[1, 2], [3]],
  };
  eq(getPath(data, 'servers[1].ports[0]'), 0, 'zero through index');
  eq(getPath(data, 'servers[0].host'), 'a', 'key after index');
  eq(getPath(data, 'servers[1].meta') === shared, true, 'returns the stored object itself');
  eq(getPath(data, 'list[1][0]'), 3, 'double index');
  eq(getPath(data, 'flags.off'), false, 'false');
  eq(getPath(data, 'flags.none'), null, 'null');
  eq(getPath(data, 'flags.empty'), '', 'empty string');
  eq(getPath(data, 'flags.zero'), 0, 'zero');
  eq(getPath(data, '01'), 'odd key', 'digit key');
  eq(getPath(data.list, '[0][1]'), 2, 'leading index');
  eq(getPath(data, ''), data, 'empty path');
  eq(getPath(data, 'servers[5].host'), undefined, 'index out of range');
  eq(getPath(data, 'flags.none.x'), undefined, 'step into null');
  eq(getPath(data, 'servers[0].host.length'), undefined, 'step into a string');
  eq(getPath(data, 'servers.length'), 2, 'array length is an own property');
  eq(getPath(data, 'flags.toString'), undefined, 'inherited property');
  eq(getPath(null, 'a'), undefined, 'null root');
  for (const bad of ['a..b', '.a', 'a.', 'a[x]', 'a[', 'a.[0]', 'a]', 'a[]', '[0]b']) {
    await throwsErr(() => getPath(data, bad), `rejects ${JSON.stringify(bad)}`);
  }
}
