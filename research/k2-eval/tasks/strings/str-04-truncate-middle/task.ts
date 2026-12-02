import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-04-truncate-middle',
  title: 'Truncate in the middle with an ellipsis',
  category: 'strings',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['truncateMiddle'],
  signature: 'export function truncateMiddle(text: string, max: number): string;',
  prompt: `Implement \`truncateMiddle(text, max)\`, which shortens long text (such as a file path) by
replacing its middle with the ellipsis character \`…\` (U+2026).

- Lengths count Unicode code points, not UTF-16 code units (an emoji counts as one).
- If \`max\` is not an integer >= 1, throw a \`RangeError\`.
- If \`text\` has at most \`max\` code points, return it unchanged.
- Otherwise return the first \`ceil((max - 1) / 2)\` code points, then \`…\`, then the last
  \`floor((max - 1) / 2)\` code points, so the result has exactly \`max\` code points.`,
};

type Truncate = (text: string, max: number) => string;

export async function check(mod: CandidateModule): Promise<void> {
  const truncateMiddle = fn<Truncate>(mod, 'truncateMiddle');
  eq(truncateMiddle('abcdefghij', 5), 'ab…ij', 'odd max');
  eq(truncateMiddle('abcdefghij', 6), 'abc…ij', 'even max: head gets the extra');
  eq(truncateMiddle('short', 5), 'short', 'fits exactly');
  eq(truncateMiddle('', 3), '', 'empty');
  eq(truncateMiddle('abcdef', 1), '…', 'only the ellipsis');
  eq(truncateMiddle('abcdef', 2), 'a…', 'empty tail');
  eq(truncateMiddle('😀😁😂🤣😃😄', 4), '😀😁…😄', 'code points');
  eq(truncateMiddle('😀😁😂', 3), '😀😁😂', 'three emoji fit in three');
  await throwsErr(() => truncateMiddle('abc', 0), 'max 0', /./);
  let rangeError = false;
  try {
    truncateMiddle('abc', 1.5);
  } catch (error) {
    rangeError = error instanceof RangeError;
  }
  eq(rangeError, true, 'non-integer max throws RangeError');
}
