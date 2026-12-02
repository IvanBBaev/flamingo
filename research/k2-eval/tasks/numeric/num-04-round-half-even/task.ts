import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-04-round-half-even',
  title: "Banker's rounding of decimal strings",
  category: 'numeric',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['roundDecimal'],
  signature: 'export function roundDecimal(value: string, places: number): string;',
  prompt: `Implement \`roundDecimal(value, places)\`, which rounds an exact decimal string to \`places\`
digits after the point using round-half-to-even, without converting through floating point.

- \`value\` always matches \`/^-?\\d+(\\.\\d+)?$/\` and may have any number of digits; \`places\` is an
  integer from 0 to 20.
- Look at all the digits dropped by rounding. If they are more than half a unit of the last kept
  place, round away from zero; if less, truncate; if exactly half (a \`5\` followed only by zeros,
  or nothing), round so that the last kept digit is even.
- The result has exactly \`places\` digits after the point (pad with zeros; no point at all when
  \`places\` is 0), no leading zeros in the integer part except a single \`0\`, and a \`-\` sign only
  when the rounded result is not zero (\`'-0.004'\` to 2 places is \`'0.00'\`).`,
};

type Round = (value: string, places: number) => string;

export function check(mod: CandidateModule): void {
  const roundDecimal = fn<Round>(mod, 'roundDecimal');
  const cases: [string, number, string][] = [
    ['2.345', 2, '2.34'],
    ['2.355', 2, '2.36'],
    ['2.3451', 2, '2.35'],
    ['2.34500', 2, '2.34'],
    ['2.5', 0, '2'],
    ['3.5', 0, '4'],
    ['-2.5', 0, '-2'],
    ['-3.5', 0, '-4'],
    ['-2.51', 0, '-3'],
    ['-0.5', 0, '0'],
    ['-0.004', 2, '0.00'],
    ['0.05', 1, '0.0'],
    ['0.15', 1, '0.2'],
    ['1.2', 3, '1.200'],
    ['7', 2, '7.00'],
    ['0099.995', 2, '100.00'],
    ['9.995', 2, '10.00'],
    ['000', 0, '0'],
    ['12345678901234567890.125', 2, '12345678901234567890.12'],
    ['12345678901234567890.1250000001', 2, '12345678901234567890.13'],
    ['0.000000000000000000005', 20, '0.00000000000000000000'],
    ['0.000000000000000000015', 20, '0.00000000000000000002'],
    ['-999.9999', 3, '-1000.000'],
  ];
  for (const [value, places, expected] of cases) {
    eq(roundDecimal(value, places), expected, `${value} to ${places}`);
  }
}
