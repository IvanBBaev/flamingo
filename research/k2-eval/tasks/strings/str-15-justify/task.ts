import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-15-justify',
  title: 'Full justification of paragraphs',
  category: 'strings',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['justify'],
  signature: 'export function justify(text: string, width: number): string[];',
  prompt: `Implement \`justify(text, width)\`, which lays out text in fully justified lines of exactly
\`width\` characters and returns the lines. Lengths are \`.length\` (UTF-16 code units).

- Paragraphs: split \`text\` into lines on \`\\n\`; a line containing only spaces and tabs (or
  nothing) is blank. Each maximal group of consecutive non-blank lines is one paragraph. Words
  are the maximal runs of characters other than space, tab and \`\\n\`.
- Fill each paragraph greedily: a line starts with the next word, and the following word is
  added while \`current length + 1 + word length <= width\`. A word longer than \`width\` gets a
  line of its own and is never broken.
- The last line of each paragraph, and every line holding a single word, is the words joined
  by single spaces with no padding (no trailing spaces).
- Every other line is padded to exactly \`width\`: with \`g\` gaps between words and \`s\` spaces to
  place (\`width\` minus the total length of the words), every gap gets \`Math.floor(s / g)\`
  spaces and the remaining \`s % g\` spaces go one each to the LAST \`s % g\` gaps (the
  rightmost ones).
- Output the lines of all paragraphs in order, with one \`''\` between consecutive paragraphs.
  Text without words gives \`[]\`.
- Throw a \`RangeError\` when \`width\` is not an integer of at least 1.`,
};

type Justify = (text: string, width: number) => string[];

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
  const justify = fn<Justify>(mod, 'justify');
  const cases: [string, number, string[]][] = [
    [
      'the quick brown fox jumps over the lazy dog',
      16,
      ['the quick  brown', 'fox  jumps  over', 'the lazy dog'],
    ],
    ['a b c d', 8, ['a b c d']],
    ['a b c d e', 8, ['a b c  d', 'e']],
    ['aa b cc dd e', 10, ['aa b cc dd', 'e']],
    ['one two three', 7, ['one two', 'three']],
    ['x yy zzz w', 9, ['x yy  zzz', 'w']],
    ['a bb c dd e ff g hh', 12, ['a bb c dd  e', 'ff g hh']],
    ['i j k l m n o', 10, ['i j k l  m', 'n o']],
    [
      'to be or not to be that is the question',
      13,
      ['to be or  not', 'to be that is', 'the question'],
    ],
    ['supercalifragilistic is long', 10, ['supercalifragilistic', 'is long']],
    ['a supercalifragilistic b c', 5, ['a', 'supercalifragilistic', 'b c']],
    ['word', 10, ['word']],
    [
      'alpha beta\n  gamma\n\n \t \ndelta epsilon zeta',
      12,
      ['alpha   beta', 'gamma', '', 'delta', 'epsilon zeta'],
    ],
    ['\n\none\n\n\n\ntwo\n', 5, ['one', '', 'two']],
    ['  \n\t\n', 5, []],
    ['', 5, []],
  ];
  for (const [text, width, expected] of cases) {
    eq(justify(text, width), expected, `${JSON.stringify(text)} at width ${width}`);
  }
  rangeError(() => justify('a', 0), 'width 0');
  rangeError(() => justify('a', 2.5), 'fractional width');
}
