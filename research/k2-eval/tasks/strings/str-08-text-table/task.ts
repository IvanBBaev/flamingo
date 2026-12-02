import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-08-text-table',
  title: 'Plain-text table with aligned columns',
  category: 'strings',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['formatTable'],
  signature: 'export function formatTable(rows: string[][]): string;',
  prompt: `Implement \`formatTable(rows)\`, which renders rows of cells as a plain-text table for a
terminal. \`rows[0]\` is the header; every row has the same number of cells.

- The width of a column is the largest \`.length\` of its cells, header included.
- Line 1 is the header, every cell left-aligned (padded on the right with spaces).
- Line 2 is the separator: for each column, \`-\` repeated to the column width.
- Then one line per data row. A data cell that matches \`/^-?\\d+(\\.\\d+)?$/\` is right-aligned
  (padded on the left); any other data cell is left-aligned.
- Cells in a line are joined with two spaces. Remove trailing spaces from every line.
- Join the lines with \`\\n\`, without a trailing newline. An empty \`rows\` gives \`''\`.`,
};

type Table = (rows: string[][]) => string;

export function check(mod: CandidateModule): void {
  const formatTable = fn<Table>(mod, 'formatTable');
  eq(
    formatTable([
      ['name', 'qty', 'price'],
      ['apple', '3', '1.25'],
      ['kiwi', '12', '0.5'],
      ['fig', '-', '10'],
    ]).split('\n'),
    [
      'name   qty  price',
      '-----  ---  -----',
      'apple    3   1.25',
      'kiwi    12    0.5',
      'fig    -       10',
    ],
    'mixed alignment',
  );
  eq(
    formatTable([
      ['k', 'note'],
      ['a', 'hi'],
      ['b', 'longer text'],
    ]).split('\n'),
    ['k  note', '-  -----------', 'a  hi', 'b  longer text'],
    'trailing spaces removed',
  );
  eq(
    formatTable([
      ['v', 'w'],
      ['1e5', '-7'],
      ['+5', '.5'],
    ]).split('\n'),
    ['v    w', '---  --', '1e5  -7', '+5   .5'],
    'only plain decimals are numbers',
  );
  eq(formatTable([['only']]), 'only\n----', 'header only');
  eq(formatTable([]), '', 'empty');
}
