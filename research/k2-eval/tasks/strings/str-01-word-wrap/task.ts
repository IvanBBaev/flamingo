import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-01-word-wrap',
  title: 'Greedy word wrap',
  category: 'strings',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['wrap'],
  signature: 'export function wrap(text: string, width: number): string[];',
  prompt: `Implement \`wrap(text, width)\`, which breaks text into lines of at most \`width\` characters.

- Words are maximal runs of non-whitespace characters; any run of whitespace (spaces, tabs,
  newlines) separates words and is otherwise ignored.
- Fill lines greedily: put as many words on a line as fit, joined by single spaces.
- A word longer than \`width\` goes on its own line, cut into pieces of exactly \`width\`
  characters, the last piece holding the remainder; the next word starts a new line.
- Return the lines in order. Text without words gives an empty array.
- \`width\` is an integer >= 1.`,
};

type Wrap = (text: string, width: number) => string[];

export function check(mod: CandidateModule): void {
  const wrap = fn<Wrap>(mod, 'wrap');
  eq(wrap('the quick brown fox', 10), ['the quick', 'brown fox'], 'basic fill');
  eq(wrap('aaa bbb ccc', 7), ['aaa bbb', 'ccc'], 'line exactly full');
  eq(wrap('  lead\tand\n\ntrail  ', 20), ['lead and trail'], 'whitespace collapses');
  eq(wrap('', 5), [], 'empty text');
  eq(wrap(' \n\t ', 5), [], 'only whitespace');
  eq(wrap('abcdefghij xy', 4), ['abcd', 'efgh', 'ij', 'xy'], 'long word is cut');
  eq(wrap('ab abcdefgh', 4), ['ab', 'abcd', 'efgh'], 'long word starts a new line');
  eq(wrap('a b c d', 1), ['a', 'b', 'c', 'd'], 'width one');
  eq(wrap('one two three four five six', 9), ['one two', 'three', 'four five', 'six'], 'mixed');
}
