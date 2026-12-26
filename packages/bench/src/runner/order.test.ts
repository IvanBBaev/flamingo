import { expect, it } from 'vitest';
import { matrixSteps, selectCells } from './order.ts';

const text = (steps: readonly { index: number; pass: number }[]) =>
  steps.map(({ index, pass }) => `${'ABCDEFGH'[index]}${pass}`).join(' ');

it('orders by file or once per pass', () => {
  const plan = { passes: 2, seed: 1 };
  expect(text(matrixSteps([0, 1, 2], { ...plan, order: 'file' }))).toBe('A1 A2 B1 B2 C1 C2');
  expect(text(matrixSteps([0, 1, 2], { ...plan, order: 'interleaved' }))).toBe('A1 B1 C1 A2 B2 C2');
});

it('AC1: shuffles every pass on its own, by the seed only', () => {
  const cells = [0, 1, 2, 3, 4, 5, 6, 7];
  const shuffled = (seed: number, selected = cells) =>
    matrixSteps(selected, { passes: 2, order: 'shuffled', seed });
  const steps = shuffled(7);
  expect(shuffled(7)).toEqual(steps);
  expect(shuffled(8)).not.toEqual(steps);
  const [first, second] = [steps.slice(0, 8), steps.slice(8)];
  for (const [i, pass] of [first, second].entries()) {
    expect(pass.every((s) => s.pass === i + 1)).toBe(true);
    expect(pass.map((s) => s.index).sort()).toEqual(cells);
  }
  expect(first.map((s) => s.index)).not.toEqual(second.map((s) => s.index));
  // A selection keeps the order the selected cells have in the whole matrix.
  expect(shuffled(7, [1, 4, 6])).toEqual(steps.filter((s) => [1, 4, 6].includes(s.index)));
});

it('AC5: selects cells by number and refuses a number that does not exist', () => {
  expect(selectCells(4)).toEqual([0, 1, 2, 3]);
  expect(selectCells(4, { only: [3, 1, 3] })).toEqual([0, 2]);
  expect(selectCells(4, { from: 3 })).toEqual([2, 3]);
  for (const bad of [{ only: [1, 5] }, { only: [0] }, { only: [] }, { from: 5 }, { from: 0 }])
    expect(() => selectCells(4, bad)).toThrow(/cell/);
  expect(() => selectCells(4, { only: [1], from: 2 })).toThrow('--only or --from');
});
