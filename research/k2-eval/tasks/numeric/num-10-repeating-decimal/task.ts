import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-10-repeating-decimal',
  title: 'Exact decimal expansion with a repeating part',
  category: 'numeric',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['toDecimal'],
  signature: 'export function toDecimal(numerator: bigint, denominator: bigint): string;',
  prompt: `Implement \`toDecimal(numerator, denominator)\`, the exact decimal expansion of the fraction
\`numerator / denominator\` (both \`bigint\`, any sign, any size).

- Throw a \`RangeError\` when \`denominator\` is \`0n\`.
- Prefix \`-\` when the value is negative; zero has no sign.
- Write the integer part in decimal (\`0\` when it is zero). If the fraction has no fractional
  part, that is the whole result (\`10n / 2n\` gives \`'5'\`).
- Otherwise write \`.\` and the fractional digits. If the expansion terminates, write all its
  digits. If it repeats, write the digits before the repeating block, then the shortest
  repeating block in parentheses, starting as early as possible: \`1n / 6n\` gives \`'0.1(6)'\`,
  \`22n / 7n\` gives \`'3.(142857)'\`, \`1n / 4n\` gives \`'0.25'\`. Never write a block of nines
  (\`(9)\`); an expansion never ends up like that when computed by long division.`,
};

type ToDecimal = (numerator: bigint, denominator: bigint) => string;

export function check(mod: CandidateModule): void {
  const toDecimal = fn<ToDecimal>(mod, 'toDecimal');
  const cases: [bigint, bigint, string][] = [
    [1n, 6n, '0.1(6)'],
    [22n, 7n, '3.(142857)'],
    [1n, 4n, '0.25'],
    [-1n, 4n, '-0.25'],
    [1n, -3n, '-0.(3)'],
    [-1n, -3n, '0.(3)'],
    [0n, 5n, '0'],
    [0n, -5n, '0'],
    [10n, 2n, '5'],
    [-7n, 1n, '-7'],
    [1n, 12n, '0.08(3)'],
    [1n, 81n, '0.(012345679)'],
    [100n, 3n, '33.(3)'],
    [3227n, 555n, '5.8(144)'],
    [1n, 1024n, '0.0009765625'],
    [123456789012345678901234567890n, 1000n, '123456789012345678901234567.89'],
    [5n, 11n, '0.(45)'],
    [-50n, 22n, '-2.(27)'],
  ];
  for (const [n, d, expected] of cases) eq(toDecimal(n, d), expected, `${n}/${d}`);
  const period = ((10n ** 96n - 1n) / 97n).toString().padStart(96, '0');
  eq(toDecimal(1n, 97n), `0.(${period})`, '1/97 has a 96-digit period');
  eq(
    toDecimal(-2n, 97n),
    `-0.(${((2n * (10n ** 96n - 1n)) / 97n).toString().padStart(96, '0')})`,
    '-2/97',
  );
  let threw = false;
  try {
    toDecimal(1n, 0n);
  } catch (error) {
    threw = error instanceof RangeError;
  }
  eq(threw, true, 'zero denominator throws a RangeError');
}
