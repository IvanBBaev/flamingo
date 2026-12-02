import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-07-business-days',
  title: 'Add business days to a calendar date',
  category: 'numeric',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['addBusinessDays'],
  signature:
    'export function addBusinessDays(start: string, days: number, holidays: readonly string[]): string;',
  prompt: `Implement \`addBusinessDays(start, days, holidays)\`. Dates are \`'YYYY-MM-DD'\` strings in
the proleptic Gregorian calendar (treat them as UTC dates; never use the current time).

- A business day is a Monday to Friday that is not listed in \`holidays\`.
- \`days\` is an integer. When \`days > 0\`, step forward one calendar day at a time from \`start\`
  and return the date on which the \`days\`-th business day is reached (\`start\` itself is never
  counted). When \`days < 0\`, do the same backwards for \`-days\` business days.
- When \`days === 0\`, return \`start\` if it is a business day, otherwise the next business day
  after it.
- Return the date in the same \`'YYYY-MM-DD'\` format.`,
};

type Add = (start: string, days: number, holidays: readonly string[]) => string;

export function check(mod: CandidateModule): void {
  const addBusinessDays = fn<Add>(mod, 'addBusinessDays');
  const winter = ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'];
  const cases: [string, number, readonly string[], string][] = [
    ['2026-12-02', 1, [], '2026-12-03'],
    ['2026-12-04', 1, [], '2026-12-07'],
    ['2026-12-05', 1, [], '2026-12-07'],
    ['2026-12-02', 0, [], '2026-12-02'],
    ['2026-12-26', 0, winter, '2026-12-28'],
    ['2026-12-24', 0, winter, '2026-12-28'],
    ['2026-12-23', 1, winter, '2026-12-28'],
    ['2026-12-23', 3, winter, '2026-12-30'],
    ['2026-12-30', 2, winter, '2027-01-05'],
    ['2026-12-28', -1, winter, '2026-12-23'],
    ['2027-01-05', -2, winter, '2026-12-30'],
    ['2026-12-07', -1, [], '2026-12-04'],
    ['2024-02-28', 1, [], '2024-02-29'],
    ['2024-02-29', 1, [], '2024-03-01'],
    ['2024-03-01', 1, [], '2024-03-04'],
    ['2023-12-29', 1, [], '2024-01-01'],
    ['2026-01-01', 260, [], '2026-12-31'],
    ['2026-12-31', -260, [], '2026-01-01'],
  ];
  for (const [start, days, holidays, expected] of cases) {
    eq(
      addBusinessDays(start, days, holidays),
      expected,
      `${start} ${days} (${holidays.length} holidays)`,
    );
  }
}
