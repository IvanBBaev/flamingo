import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-06-free-slots',
  title: 'Free meeting slots in a working day',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['freeSlots'],
  signature: `export function freeSlots(
  busy: readonly (readonly [number, number])[],
  dayStart: number,
  dayEnd: number,
  minLength: number,
): [number, number][];`,
  prompt: `Implement \`freeSlots(busy, dayStart, dayEnd, minLength)\` for a calendar assistant. Times
are integers (minutes).

- Every interval is half-open: \`[s, e)\` covers the times \`s <= t < e\`. The day is
  \`[dayStart, dayEnd)\`.
- \`busy\` intervals come from several calendars: they may be unsorted, overlap, touch, or
  extend outside the day. An interval with \`e <= s\` is empty and ignored.
- Return the maximal free intervals \`[s, e]\` (as two-element arrays, still meaning
  half-open \`[s, e)\`) inside the day that no busy interval covers, in ascending order,
  keeping only those with length \`e - s >= minLength\`. Busy intervals that touch, such as
  \`[60, 90)\` and \`[90, 120)\`, leave no free time between them.
- If \`dayEnd <= dayStart\` return \`[]\`. Do not modify the input.`,
};

type FreeSlots = (
  busy: readonly (readonly [number, number])[],
  dayStart: number,
  dayEnd: number,
  minLength: number,
) => [number, number][];

function oracle(
  busy: readonly (readonly [number, number])[],
  dayStart: number,
  dayEnd: number,
  minLength: number,
): [number, number][] {
  const out: [number, number][] = [];
  let runStart: number | null = null;
  for (let t = dayStart; t <= dayEnd; t += 1) {
    const free = t < dayEnd && !busy.some(([s, e]) => s <= t && t < e);
    if (free && runStart === null) runStart = t;
    if (!free && runStart !== null) {
      if (t - runStart >= minLength) out.push([runStart, t]);
      runStart = null;
    }
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const freeSlots = fn<FreeSlots>(mod, 'freeSlots');
  const busy: [number, number][] = [
    [600, 630],
    [540, 570],
    [560, 600],
    [700, 760],
    [760, 800],
    [900, 880],
    [1000, 1200],
    [480, 485],
  ];
  const three: [number, number][] = [
    [485, 540],
    [630, 700],
    [800, 1000],
  ];
  eq(freeSlots(busy, 480, 1020, 30), three, 'overlapping, touching, empty and outside intervals');
  eq(freeSlots(busy, 480, 1020, 55), three, 'slot exactly as long as the minimum is kept');
  eq(freeSlots(busy, 480, 1020, 56), three.slice(1), 'slot one minute short is dropped');
  eq(freeSlots(busy, 480, 1020, 70), three.slice(1), 'second exact-length slot is kept');
  eq(freeSlots(busy, 480, 1020, 71), [[800, 1000]], 'only the long afternoon slot');
  eq(freeSlots([], 0, 10, 1), [[0, 10]], 'empty calendar');
  eq(freeSlots([[-5, 50]], 0, 10, 1), [], 'busy all day');
  eq(freeSlots([], 10, 10, 0), [], 'empty day');
  const next = rng(6060);
  for (let round = 0; round < 40; round += 1) {
    const intervals: [number, number][] = [];
    const n = randInt(next, 0, 8);
    for (let i = 0; i < n; i += 1) {
      const s = randInt(next, -5, 60);
      intervals.push([s, s + randInt(next, -3, 15)]);
    }
    const minLength = randInt(next, 1, 6);
    eq(
      freeSlots(intervals, 0, 50, minLength),
      oracle(intervals, 0, 50, minLength),
      `random calendar ${round}`,
    );
  }
}
