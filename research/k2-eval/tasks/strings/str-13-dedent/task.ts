import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-13-dedent',
  title: 'Remove common indentation with tab stops',
  category: 'strings',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['dedent'],
  signature: 'export function dedent(text: string, tabSize: number): string;',
  prompt: `Implement \`dedent(text, tabSize)\`, which removes the indentation shared by all non-blank
lines of a block of text.

- Split \`text\` into lines on \`\\n\` only. "Whitespace" below means only space and tab.
- A blank line contains nothing but whitespace (or nothing). Every blank line becomes \`''\`.
- The indentation of a non-blank line is measured in columns over its leading whitespace,
  starting at column 0: a space advances one column; a tab advances to the next multiple of
  \`tabSize\` (so with \`tabSize\` 4, a tab at column 0, 1, 2 or 3 moves to column 4).
- Let \`common\` be the smallest indentation among the non-blank lines. Each non-blank line is
  rewritten as \`' '.repeat(indent - common)\` followed by the line with its leading whitespace
  removed. Tabs after the first non-whitespace character are kept unchanged.
- Remove all blank lines at the start and at the end, then join the lines with \`\\n\`. If no
  line is non-blank, return \`''\`.
- Throw a \`RangeError\` when \`tabSize\` is not an integer of at least 1.`,
};

type Dedent = (text: string, tabSize: number) => string;

function rangeError(run: () => unknown, label: string): void {
  try {
    run();
  } catch (error) {
    eq(error instanceof RangeError, true, `${label}: throws a RangeError`);
    return;
  }
  eq('returned', 'threw', `${label}: throws a RangeError`);
}

export function check(mod: CandidateModule): void {
  const dedent = fn<Dedent>(mod, 'dedent');
  eq(dedent('\n    a\n      b\n    c\n', 4), 'a\n  b\nc', 'spaces');
  eq(dedent('  a\n \n\n  b', 4), 'a\n\n\nb', 'inner blank lines');
  eq(dedent('\tx\n\t\ty', 4), 'x\n    y', 'tabs');
  eq(dedent(' \tx\n    y', 4), 'x\ny', 'space then tab reaches the tab stop');
  eq(dedent('  \tif x:\n    \ty', 4), 'if x:\n    y', 'tab stops depend on the column');
  eq(dedent('\tx\n        y\n          z', 8), 'x\ny\n  z', 'tab size 8');
  eq(dedent('   \t a\n  b', 3), '     a\nb', 'tab size 3');
  eq(dedent('  a\tb\n  c', 4), 'a\tb\nc', 'inner tab kept');
  eq(dedent('a\n  b', 4), 'a\n  b', 'nothing to remove');
  eq(dedent(' \n\t\n  ', 4), '', 'only blank lines');
  eq(dedent('', 2), '', 'empty');
  eq(dedent('    x  \n      y', 2), 'x  \n  y', 'trailing spaces kept');
  rangeError(() => dedent('x', 0), 'tab size 0');
  rangeError(() => dedent('x', 1.5), 'fractional tab size');
}
