import { assert, ctor, eq } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-03-bitset',
  title: 'Fixed-size bit set',
  category: 'data-structures',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['BitSet'],
  signature: `export class BitSet {
  constructor(size: number);
  readonly size: number;
  set(index: number): void;
  clear(index: number): void;
  toggle(index: number): void;
  has(index: number): boolean;
  count(): number;
  toArray(): number[];
}`,
  prompt: `Implement the class \`BitSet\`, a set of bit positions \`0 .. size - 1\`, all initially off.

- \`set(index)\` turns the bit on, \`clear(index)\` turns it off, \`toggle(index)\` flips it,
  \`has(index)\` tells whether it is on.
- \`count()\` returns how many bits are on; \`toArray()\` returns the positions that are on, in
  ascending order.
- \`set\`, \`clear\`, \`toggle\` and \`has\` throw a \`RangeError\` when \`index\` is not an integer
  or is outside \`0 .. size - 1\`.
- \`size\` is a non-negative integer and may be large (for example 100 000); positions above 31
  must work like any other.`,
};

type Bits = {
  readonly size: number;
  set(index: number): void;
  clear(index: number): void;
  toggle(index: number): void;
  has(index: number): boolean;
  count(): number;
  toArray(): number[];
};

function rangeError(run: () => unknown, label: string): void {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof RangeError, `${label}: expected a RangeError`);
    return;
  }
  assert.fail(`${label}: expected a RangeError`);
}

export function check(mod: CandidateModule): void {
  const BitSet = ctor<new (size: number) => Bits>(mod, 'BitSet');
  const bits = new BitSet(70);
  eq([bits.size, bits.count(), bits.toArray()], [70, 0, []], 'empty set');
  for (const index of [0, 31, 32, 33, 63, 64, 69]) bits.set(index);
  eq(bits.toArray(), [0, 31, 32, 33, 63, 64, 69], 'word boundaries');
  eq(bits.count(), 7, 'count');
  bits.set(31);
  eq(bits.count(), 7, 'setting twice counts once');
  bits.clear(32);
  bits.clear(5);
  bits.toggle(64);
  bits.toggle(65);
  eq(bits.toArray(), [0, 31, 33, 63, 65, 69], 'clear and toggle');
  eq([bits.has(31), bits.has(32), bits.has(65), bits.has(66)], [true, false, true, false], 'has');
  rangeError(() => bits.set(70), 'set(size)');
  rangeError(() => bits.has(-1), 'has(-1)');
  rangeError(() => bits.toggle(1.5), 'toggle(1.5)');
  rangeError(() => bits.clear(1000), 'clear far out of range');
  eq(bits.count(), 6, 'errors change nothing');
  const big = new BitSet(100000);
  for (let i = 0; i < 100000; i += 7) big.set(i);
  eq(big.count(), Math.ceil(100000 / 7), 'large set count');
  eq([big.has(99995), big.has(99996)], [true, false], 'large index');
  eq(new BitSet(0).toArray(), [], 'size zero');
}
