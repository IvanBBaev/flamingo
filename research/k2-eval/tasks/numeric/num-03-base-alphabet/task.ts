import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-03-base-alphabet',
  title: 'Encode and decode bigints with a custom digit alphabet',
  category: 'numeric',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['encode', 'decode'],
  signature: `export function encode(value: bigint, alphabet: string): string;
export function decode(text: string, alphabet: string): bigint;`,
  prompt: `Implement positional number encoding with a custom digit alphabet. The base is
\`alphabet.length\`; the character at index \`k\` is the digit with value \`k\`; the most significant
digit comes first. Treat strings as UTF-16 code units (alphabets in the tests are ASCII).

- \`encode(value, alphabet)\` returns the shortest digit string for \`value\`; \`0n\` encodes as
  the single digit \`alphabet[0]\`.
- \`decode(text, alphabet)\` returns the value; leading zero digits are allowed
  (with \`'0123456789'\`, \`'007'\` decodes to \`7n\`).

Both throw a \`RangeError\` when the alphabet has fewer than 2 characters or contains a character
twice. \`encode\` throws a \`RangeError\` for a negative value. \`decode\` throws a \`RangeError\` for
an empty \`text\` or a character that is not in the alphabet. Values can be far larger than
\`Number.MAX_SAFE_INTEGER\`.`,
};

type Encode = (value: bigint, alphabet: string) => string;
type Decode = (text: string, alphabet: string) => bigint;

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function rangeError(run: () => unknown, label: string): void {
  try {
    run();
  } catch (error) {
    eq(error instanceof RangeError, true, `${label}: throws a RangeError`);
    return;
  }
  eq('returned', 'threw', `${label}: throws a RangeError`);
}

export function check(mod: CandidateModule): void {
  const encode = fn<Encode>(mod, 'encode');
  const decode = fn<Decode>(mod, 'decode');
  eq(encode(5n, '01'), '101', 'binary');
  eq(encode(0n, '01'), '0', 'zero');
  eq(encode(0n, 'xyz'), 'x', 'zero with letters');
  eq(encode(255n, '0123456789abcdef'), 'ff', 'hex');
  eq(encode(61n, B62), 'z', 'base 62 top digit');
  eq(encode(62n, B62), '10', 'base 62 carry');
  eq(encode(2n ** 64n, B62), 'LygHa16AHYG', 'base 62 of 2^64');
  eq(encode(7n, 'ab'), 'bbb', 'two letters');
  eq(decode('101', '01'), 5n, 'decode binary');
  eq(decode('007', '0123456789'), 7n, 'leading zeros');
  eq(decode('x', 'xyz'), 0n, 'decode zero');
  eq(decode('LygHa16AHYG', B62), 2n ** 64n, 'decode 2^64');
  const next = rng(303);
  for (let i = 0; i < 40; i += 1) {
    let value = 0n;
    const words = randInt(next, 0, 6);
    for (let w = 0; w < words; w += 1) value = value * 1000003n + BigInt(randInt(next, 0, 1000002));
    const alphabet = B62.slice(0, randInt(next, 2, 36));
    const lower = alphabet.toLowerCase();
    eq(encode(value, lower), value.toString(lower.length), `encode ${value} base ${lower.length}`);
    eq(decode(encode(value, alphabet), alphabet), value, `round trip ${value}`);
  }
  rangeError(() => encode(-1n, '01'), 'negative value');
  rangeError(() => encode(1n, 'a'), 'one-character alphabet');
  rangeError(() => encode(1n, 'abca'), 'duplicate in alphabet');
  rangeError(() => decode('', '01'), 'empty text');
  rangeError(() => decode('102', '01'), 'unknown digit');
  rangeError(() => decode('1', 'aa'), 'decode with duplicate alphabet');
}
