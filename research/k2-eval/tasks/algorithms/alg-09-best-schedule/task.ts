import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-09-best-schedule',
  title: 'Most valuable set of non-overlapping bookings',
  category: 'algorithms',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['maxValue'],
  signature: `export type Booking = { readonly start: number; readonly end: number; readonly value: number };
export function maxValue(bookings: readonly Booking[]): number;`,
  prompt: `Implement \`maxValue(bookings)\` for a room-rental service that must pick which booking
requests to accept for a single room.

- Each booking occupies the half-open interval \`[start, end)\`; \`start\` and \`end\` are
  integers with \`start < end\`, and \`value\` is a positive integer.
- Two bookings are compatible when their intervals do not overlap. Bookings that only touch
  (one ends exactly when the other starts) are compatible.
- Return the largest total value of any set of pairwise compatible bookings (0 for an empty
  input). Only the number is needed.
- The input may be in any order and may contain identical bookings. It can contain 100,000
  bookings, so the solution must run in O(n log n). Do not modify the input.`,
};

type Booking = { readonly start: number; readonly end: number; readonly value: number };
type MaxValue = (bookings: readonly Booking[]) => number;

function oracle(bookings: readonly Booking[]): number {
  const byEnd = [...bookings].sort((a, b) => a.end - b.end);
  const ends = byEnd.map((b) => b.end);
  const best = new Float64Array(byEnd.length + 1);
  for (let i = 0; i < byEnd.length; i += 1) {
    const job = byEnd[i] as Booking;
    let lo = 0;
    let hi = i;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((ends[mid] as number) <= job.start) lo = mid + 1;
      else hi = mid;
    }
    best[i + 1] = Math.max(best[i] as number, (best[lo] as number) + job.value);
  }
  return best[byEnd.length] as number;
}

export function check(mod: CandidateModule): void {
  const maxValue = fn<MaxValue>(mod, 'maxValue');
  eq(
    maxValue([
      { start: 9, end: 12, value: 5 },
      { start: 10, end: 14, value: 9 },
      { start: 12, end: 15, value: 5 },
      { start: 8, end: 9, value: 2 },
    ]),
    12,
    'touching bookings combine',
  );
  eq(
    maxValue([
      { start: 0, end: 10, value: 10 },
      { start: 0, end: 5, value: 6 },
      { start: 5, end: 10, value: 6 },
    ]),
    12,
    'two short bookings beat one long one',
  );
  eq(maxValue([]), 0, 'empty');
  eq(
    maxValue([
      { start: 1, end: 3, value: 4 },
      { start: 1, end: 3, value: 4 },
    ]),
    4,
    'identical bookings overlap',
  );
  const next = rng(9090);
  for (let round = 0; round < 40; round += 1) {
    const list: Booking[] = [];
    const n = randInt(next, 0, 25);
    for (let i = 0; i < n; i += 1) {
      const start = randInt(next, 0, 40);
      list.push({ start, end: start + randInt(next, 1, 8), value: randInt(next, 1, 9) });
    }
    eq(maxValue(list), oracle(list), `random requests ${round}`);
  }
  const large: Booking[] = [];
  for (let i = 0; i < 100_000; i += 1) {
    const start = randInt(next, 0, 1_000_000);
    large.push({ start, end: start + randInt(next, 1, 1000), value: randInt(next, 1, 100) });
  }
  eq(maxValue(large), oracle(large), '100k bookings');
}
