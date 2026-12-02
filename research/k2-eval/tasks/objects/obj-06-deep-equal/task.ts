import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-06-deep-equal',
  title: 'Structural equality for common built-ins',
  category: 'objects',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['deepEqual'],
  signature: 'export function deepEqual(a: unknown, b: unknown): boolean;',
  prompt: `Implement \`deepEqual(a, b)\`, which reports whether two values are structurally equal.
The inputs never contain cycles. Apply the first rule that fits:

1. If \`a === b\`, they are equal. Two \`NaN\` numbers are also equal. (\`0\` and \`-0\` are
   equal because \`0 === -0\`.)
2. If either value is not an object (\`typeof\` is not \`'object'\`, or the value is \`null\`),
   they are not equal. Functions are therefore equal only to themselves.
3. Objects with different prototypes (\`Object.getPrototypeOf\`) are not equal.
4. Dates are equal when \`getTime()\` values are equal by rule 1 (two invalid dates are equal).
5. Regular expressions are equal when \`source\` and \`flags\` are both equal.
6. Maps are equal when they have the same size and, for every key of \`a\`, \`b.has(key)\` is
   true and the two values for that key are deeply equal.
7. Sets are equal when they have the same size and \`b.has(item)\` is true for every item of
   \`a\` (object items are matched by identity).
8. Any other objects, arrays included, are equal when they have the same set of own
   enumerable string keys (in any order) and the values under each key are deeply equal. For
   arrays this also compares the length, because index keys differ.`,
};

type DeepEqual = (a: unknown, b: unknown) => boolean;

class Box {
  readonly v: number;
  constructor(v: number) {
    this.v = v;
  }
}
class OtherBox {
  readonly v: number;
  constructor(v: number) {
    this.v = v;
  }
}

const CASES: readonly (readonly [string, unknown, unknown, boolean])[] = [
  ['same number', 1, 1, true],
  ['NaN', NaN, NaN, true],
  ['zeros', 0, -0, true],
  ['string vs number', '1', 1, false],
  ['null vs object', null, {}, false],
  ['undefined vs null', undefined, null, false],
  ['nested objects', { a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }, true],
  ['key order', { a: 1, b: 2 }, { b: 2, a: 1 }, true],
  ['extra key in b', { a: 1 }, { a: 1, b: 2 }, false],
  ['extra key in a', { a: 1, b: 2 }, { a: 1 }, false],
  ['undefined value vs missing key', { a: 1, b: undefined }, { a: 1, c: undefined }, false],
  ['array lengths', [1, 2], [1, 2, 3], false],
  ['array vs object', [1], { 0: 1 }, false],
  ['class instances', new Box(1), new Box(1), true],
  ['different classes', new Box(1), new OtherBox(1), false],
  ['null prototype', Object.create(null) as object, {}, false],
  ['dates', new Date(5), new Date(5), true],
  ['different dates', new Date(5), new Date(6), false],
  ['invalid dates', new Date(NaN), new Date(NaN), true],
  ['regexps', /a+/gi, /a+/gi, true],
  ['regexp flags', /a+/g, /a+/i, false],
  [
    'maps',
    new Map<unknown, unknown>([
      ['k', { x: [1] }],
      [1, 2],
    ]),
    new Map<unknown, unknown>([
      [1, 2],
      ['k', { x: [1] }],
    ]),
    true,
  ],
  ['map values', new Map([['k', { x: 1 }]]), new Map([['k', { x: 2 }]]), false],
  ['map keys', new Map([['k', 1]]), new Map([['j', 1]]), false],
  [
    'map sizes',
    new Map([['k', 1]]),
    new Map([
      ['k', 1],
      ['j', 2],
    ]),
    false,
  ],
  ['sets', new Set([1, 'a', NaN]), new Set([NaN, 'a', 1]), true],
  ['set object items by identity', new Set([{}]), new Set([{}]), false],
  ['set sizes', new Set([1]), new Set([1, 2]), false],
  ['functions', () => 1, () => 1, false],
  ['nested NaN', { v: [NaN] }, { v: [NaN] }, true],
];

export function check(mod: CandidateModule): void {
  const deepEqual = fn<DeepEqual>(mod, 'deepEqual');
  for (const [label, a, b, expected] of CASES) {
    eq(deepEqual(a, b), expected, label);
  }
  const shared = { s: 1 };
  eq(deepEqual(new Set([shared]), new Set([shared])), true, 'set with the same object');
  const fnValue = (): number => 1;
  eq(deepEqual({ f: fnValue }, { f: fnValue }), true, 'same function');
}
