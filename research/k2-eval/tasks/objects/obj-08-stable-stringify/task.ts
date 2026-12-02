import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-08-stable-stringify',
  title: 'Deterministic JSON with sorted keys',
  category: 'objects',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['stableStringify'],
  signature: 'export function stableStringify(value: unknown): string;',
  prompt: `Implement \`stableStringify(value)\`, which serialises a value to compact JSON exactly
like \`JSON.stringify(value)\` (no indentation argument, no replacer), except that the keys
of every object, at every depth, are written in ascending order as sorted by the default
\`Array.prototype.sort()\` (UTF-16 code unit order). Arrays keep their element order.

The usual \`JSON.stringify\` rules still apply at every depth: a \`toJSON\` method is called
(with the property key, or \`''\` at the top level) and its result is serialised instead;
strings are escaped as \`JSON.stringify\` escapes them; \`NaN\` and infinite numbers become
\`null\`; object properties whose value is \`undefined\`, a function or a symbol are left out;
array elements that are \`undefined\`, a function or a symbol become \`null\`; only own
enumerable string keys are written.

The top-level value is never \`undefined\`, a function or a symbol, and never a BigInt.

The same object may appear several times in different places (that is fine and is written
each time), but if an object contains itself (directly or through its descendants), throw a
\`TypeError\`.`,
};

type Stringify = (value: unknown) => string;

export function check(mod: CandidateModule): void {
  const stringify = fn<Stringify>(mod, 'stableStringify');
  eq(stringify({ b: 1, a: 2 }), '{"a":2,"b":1}', 'top-level keys');
  eq(
    stringify({ z: { y: 1, x: [{ d: 1, c: 2 }] }, a: null }),
    '{"a":null,"z":{"x":[{"c":2,"d":1}],"y":1}}',
    'nested keys sorted',
  );
  eq(
    stringify({ B: 1, a: 1, _: 1, '10': 1, '9': 1 }),
    '{"10":1,"9":1,"B":1,"_":1,"a":1}',
    'sort order',
  );
  eq(stringify([3, 'x', true, null]), '[3,"x",true,null]', 'array order kept');
  eq(
    stringify({ u: undefined, f: () => 1, s: Symbol('s'), ok: 1 }),
    '{"ok":1}',
    'omitted properties',
  );
  eq(stringify([undefined, () => 1, NaN, Infinity]), '[null,null,null,null]', 'array nulls');
  eq(stringify('he said "hi"\n'), '"he said \\"hi\\"\\n"', 'string escapes');
  eq(stringify({ when: new Date(0) }), '{"when":"1970-01-01T00:00:00.000Z"}', 'Date toJSON');
  const custom = { toJSON: (key: string) => ({ k: key, b: 2, a: 1 }) };
  eq(stringify({ item: custom }), '{"item":{"a":1,"b":2,"k":"item"}}', 'toJSON result sorted');
  eq(stringify([custom]), '[{"a":1,"b":2,"k":"0"}]', 'toJSON key in array');
  eq(stringify(custom), '{"a":1,"b":2,"k":""}', 'toJSON at the top level');
  eq(stringify(42), '42', 'number');
  eq(stringify({}), '{}', 'empty object');
  eq(stringify([]), '[]', 'empty array');
  const shared = { y: 2, x: 1 };
  eq(
    stringify({ p: shared, q: [shared] }),
    '{"p":{"x":1,"y":2},"q":[{"x":1,"y":2}]}',
    'shared object',
  );
  const loop: Record<string, unknown> = { a: 1 };
  loop['self'] = { inner: loop };
  let error: unknown;
  try {
    stringify(loop);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof TypeError, 'cycle throws a TypeError');
}
