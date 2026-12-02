import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-02-ordinal',
  title: 'English ordinal suffixes',
  category: 'numeric',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['ordinal'],
  signature: 'export function ordinal(n: number): string;',
  prompt: `Implement \`ordinal(n)\` for a non-negative safe integer \`n\`. It returns the decimal digits
of \`n\` followed by its English ordinal suffix:

- \`th\` when the last two digits (\`n % 100\`) are 11, 12 or 13;
- otherwise \`st\` when the last digit is 1, \`nd\` when it is 2, \`rd\` when it is 3;
- otherwise \`th\`.

Examples: \`'1st'\`, \`'12th'\`, \`'23rd'\`, \`'0th'\`.`,
};

type Ordinal = (n: number) => string;

export function check(mod: CandidateModule): void {
  const ordinal = fn<Ordinal>(mod, 'ordinal');
  const cases: [number, string][] = [
    [0, '0th'],
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [10, '10th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [100, '100th'],
    [101, '101st'],
    [111, '111th'],
    [112, '112th'],
    [113, '113th'],
    [1002, '1002nd'],
    [2011, '2011th'],
    [9007199254740991, '9007199254740991st'],
  ];
  for (const [n, expected] of cases) eq(ordinal(n), expected, String(n));
}
