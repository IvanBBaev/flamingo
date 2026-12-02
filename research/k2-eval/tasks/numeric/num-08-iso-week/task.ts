import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-08-iso-week',
  title: 'ISO 8601 week date',
  category: 'numeric',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['isoWeek'],
  signature: 'export function isoWeek(date: string): string;',
  prompt: `Implement \`isoWeek(date)\`, which returns the ISO 8601 week of a \`'YYYY-MM-DD'\` date (years
1000..9999, proleptic Gregorian calendar, treated as a UTC date; never use the current time) in
the form \`'GGGG-Www'\`, where \`GGGG\` is the four-digit ISO week-numbering year and \`ww\` the
two-digit week number.

ISO weeks start on Monday. Week 1 of a week-numbering year is the week that contains that
year's 4 January (equivalently, its first Thursday). A week belongs to the week-numbering year
of its Thursday, so the first days of January can fall in week 52 or 53 of the previous year and
the last days of December in week 1 of the next year. Examples: \`'2021-01-01'\` gives
\`'2020-W53'\`, \`'2024-12-30'\` gives \`'2025-W01'\`.`,
};

type IsoWeek = (date: string) => string;

const DAY_MS = 86_400_000;

function utc(year: number, month: number, day: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return d.getTime();
}

function week1Monday(year: number): number {
  const jan4 = utc(year, 1, 4);
  const offset = (new Date(jan4).getUTCDay() + 6) % 7;
  return jan4 - offset * DAY_MS;
}

function oracle(year: number, month: number, day: number): string {
  const ms = utc(year, month, day);
  let weekYear = year + 1;
  while (week1Monday(weekYear) > ms) weekYear -= 1;
  const week = Math.floor((ms - week1Monday(weekYear)) / (7 * DAY_MS)) + 1;
  return `${weekYear}-W${String(week).padStart(2, '0')}`;
}

export function check(mod: CandidateModule): void {
  const isoWeek = fn<IsoWeek>(mod, 'isoWeek');
  const cases: [string, string][] = [
    ['2021-01-01', '2020-W53'],
    ['2021-01-03', '2020-W53'],
    ['2021-01-04', '2021-W01'],
    ['2024-12-29', '2024-W52'],
    ['2024-12-30', '2025-W01'],
    ['2026-01-01', '2026-W01'],
    ['2026-12-02', '2026-W49'],
    ['2026-12-31', '2026-W53'],
    ['2027-01-03', '2026-W53'],
    ['2027-01-04', '2027-W01'],
    ['2008-12-29', '2009-W01'],
    ['2010-01-03', '2009-W53'],
    ['2000-02-29', '2000-W09'],
    ['1900-01-01', '1900-W01'],
  ];
  for (const [date, expected] of cases) eq(isoWeek(date), expected, date);
  const next = rng(808);
  for (let i = 0; i < 300; i += 1) {
    const year = randInt(next, 1000, 9999);
    const month = randInt(next, 1, 12);
    const day = randInt(next, 1, 28);
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    eq(isoWeek(date), oracle(year, month, day), date);
  }
  for (let year = 1999; year <= 2040; year += 1) {
    for (const [month, day] of [
      [1, 1],
      [1, 2],
      [1, 3],
      [12, 29],
      [12, 30],
      [12, 31],
    ] as const) {
      const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      eq(isoWeek(date), oracle(year, month, day), date);
    }
  }
}
