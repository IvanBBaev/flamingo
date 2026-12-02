import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-05-varint',
  title: 'Unsigned LEB128 varints up to 2^53 - 1',
  category: 'node-io',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['encodeVarint', 'decodeVarints'],
  signature: `export function encodeVarint(n: number): Uint8Array;
export function decodeVarints(bytes: Uint8Array): number[];`,
  prompt: `Implement unsigned LEB128 variable-length integers for JavaScript numbers.

Encoding: split the value into 7-bit groups, least significant group first. Each group is
one byte; every byte except the last has its high bit (\`0x80\`) set. Zero is the single
byte \`0x00\`; 300 is \`0xac 0x02\`.

- \`encodeVarint(n)\` returns the shortest encoding of \`n\` as a \`Uint8Array\` (a \`Buffer\`
  is fine). It throws a \`RangeError\` unless \`n\` is a safe integer (\`Number.isSafeInteger\`)
  and \`n >= 0\`. Values go up to \`2 ** 53 - 1\`, well beyond 32 bits.
- \`decodeVarints(bytes)\` decodes a concatenation of zero or more varints and returns their
  values in order. Non-shortest encodings (extra \`0x80\` bytes before a final \`0x00\`)
  decode normally. You may assume no complete varint in the input exceeds \`2 ** 53 - 1\`.
  If the input ends in the middle of a varint (the last byte has its high bit set), throw a
  \`RangeError\`.`,
};

type Encode = (n: number) => Uint8Array;
type Decode = (bytes: Uint8Array) => number[];

function oracle(n: number): number[] {
  let v = BigInt(n);
  const out: number[] = [];
  do {
    const group = Number(v & 0x7fn);
    v >>= 7n;
    out.push(v > 0n ? group | 0x80 : group);
  } while (v > 0n);
  return out;
}

function expectRangeError(run: () => unknown, label: string): void {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof RangeError, `${label}: expected a RangeError`);
    return;
  }
  assert.fail(`${label}: expected a RangeError`);
}

export function check(mod: CandidateModule): void {
  const encodeVarint = fn<Encode>(mod, 'encodeVarint');
  const decodeVarints = fn<Decode>(mod, 'decodeVarints');
  eq([...encodeVarint(0)], [0], 'zero');
  eq([...encodeVarint(127)], [0x7f], '127');
  eq([...encodeVarint(128)], [0x80, 0x01], '128');
  eq([...encodeVarint(300)], [0xac, 0x02], '300');
  eq([...encodeVarint(2 ** 32)], oracle(2 ** 32), '2^32');
  eq([...encodeVarint(2 ** 53 - 1)], oracle(2 ** 53 - 1), '2^53 - 1');
  for (const bad of [-1, 1.5, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY]) {
    expectRangeError(() => encodeVarint(bad), `encodeVarint(${bad})`);
  }

  eq(decodeVarints(new Uint8Array([])), [], 'decode empty');
  eq(decodeVarints(new Uint8Array([0xac, 0x02, 0x00, 0x7f])), [300, 0, 127], 'decode several');
  eq(decodeVarints(new Uint8Array([0x80, 0x80, 0x00, 0x81, 0x00])), [0, 1], 'non-shortest');
  eq(decodeVarints(new Uint8Array(oracle(2 ** 53 - 1))), [2 ** 53 - 1], 'decode max');
  eq(decodeVarints(new Uint8Array(oracle(2 ** 40 + 5))), [2 ** 40 + 5], 'decode 2^40 + 5');
  expectRangeError(() => decodeVarints(new Uint8Array([0x01, 0x80])), 'truncated');
  expectRangeError(() => decodeVarints(new Uint8Array([0xff])), 'truncated single byte');

  const next = rng(128);
  const values: number[] = [];
  const bytes: number[] = [];
  for (let i = 0; i < 2000; i += 1) {
    const bits = randInt(next, 0, 53);
    const n = Math.floor(next() * 2 ** bits);
    values.push(n);
    const encoded = oracle(n);
    bytes.push(...encoded);
    eq([...encodeVarint(n)], encoded, `encode ${n}`);
  }
  eq(decodeVarints(new Uint8Array(bytes)), values, 'decode stream');
}
