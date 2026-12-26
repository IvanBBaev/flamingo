// Which cells of a matrix run, how often and in which order (P0-59).
import { createHash, randomInt } from 'node:crypto';

/**
 * `file`: every pass of a cell before the next cell (A A B B). `interleaved`: every cell once
 * per pass (A B A B). `shuffled`: as `interleaved`, with each pass in its own seeded order.
 */
export const MATRIX_ORDERS = ['file', 'interleaved', 'shuffled'] as const;
export type MatrixOrder = (typeof MATRIX_ORDERS)[number];
export const MAX_SEED = 2 ** 32 - 1;

/** One measurement of one cell. `index` counts from 0, `pass` from 1. */
export type MatrixStep = { readonly index: number; readonly pass: number };

/** Cell numbers as the user writes them, counted from 1. */
export type CellSelection = {
  readonly only?: readonly number[] | undefined;
  readonly from?: number | undefined;
};

/** A selection that names no existing cell; `memfit bench` exits 2. */
export class CellSelectionError extends Error {
  override readonly name = 'CellSelectionError';
}

/** The selected cell indexes in file order. */
export function selectCells(count: number, { only, from }: CellSelection = {}): number[] {
  if (only !== undefined && from !== undefined)
    throw new CellSelectionError('choose --only or --from');
  if (only?.length === 0) throw new CellSelectionError('--only names no cell');
  for (const n of only ?? (from === undefined ? [] : [from]))
    if (!Number.isInteger(n) || n < 1 || n > count)
      throw new CellSelectionError(`cell ${n} does not exist, the matrix has cells 1 to ${count}`);
  const all = Array.from({ length: count }, (_, index) => index);
  if (only) return all.filter((index) => only.includes(index + 1));
  return from === undefined ? all : all.slice(from - 1);
}

export function drawSeed(): number {
  return randomInt(MAX_SEED + 1);
}

/** A cell's place in a pass depends on seed, pass and index only, not on the selection. */
function rank(seed: number, { index, pass }: MatrixStep): string {
  return createHash('sha256').update(`${seed}:${pass}:${index}`).digest('hex');
}

/** The steps of the given cells in running order. */
export function matrixSteps(
  cells: readonly number[],
  { passes, order, seed }: { passes: number; order: MatrixOrder; seed: number },
): MatrixStep[] {
  const numbers = Array.from({ length: passes }, (_, i) => i + 1);
  if (order === 'file') return cells.flatMap((index) => numbers.map((pass) => ({ index, pass })));
  return numbers.flatMap((pass) => {
    const steps = cells.map((index) => ({ index, pass }));
    if (order === 'interleaved') return steps;
    return steps
      .map((step) => ({ step, key: rank(seed, step) }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map(({ step }) => step);
  });
}
