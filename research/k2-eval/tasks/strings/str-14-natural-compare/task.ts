import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-14-natural-compare',
  title: 'Case-insensitive natural sort order',
  category: 'strings',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['naturalCompare'],
  signature: 'export function naturalCompare(a: string, b: string): number;',
  prompt: `Implement \`naturalCompare(a, b)\`, a comparator for \`Array.prototype.sort\` that orders
strings "naturally" (\`file2\` before \`file10\`). It returns a negative number when \`a\` sorts
first, a positive number when \`b\` sorts first, and \`0\` only when \`a === b\`.

1. Split each string into chunks: maximal runs of ASCII digits \`0-9\` and maximal runs of
   anything else.
2. Compare the chunk lists position by position; the first difference decides:
   - two digit chunks compare by numeric value (digit runs can be arbitrarily long; leading
     zeros do not change the value);
   - two other chunks compare after \`toLowerCase()\`, by UTF-16 code units (no locale rules; a
     chunk that is a prefix of the other sorts first);
   - a digit chunk sorts before a non-digit chunk.
3. If all compared chunks are equal, the string with fewer chunks sorts first.
4. If still equal, compare \`a\` and \`b\` as plain strings by UTF-16 code units (so \`'A'\` sorts
   before \`'a'\`, and \`'x01'\` before \`'x1'\`).`,
};

type Compare = (a: string, b: string) => number;

export function check(mod: CandidateModule): void {
  const naturalCompare = fn<Compare>(mod, 'naturalCompare');
  const sign = (a: string, b: string): number => Math.sign(naturalCompare(a, b));
  const cases: [string, string, number][] = [
    ['file2', 'file10', -1],
    ['file10', 'file2', 1],
    ['apple', 'Banana', -1],
    ['Banana', 'apple', 1],
    ['img007', 'img10', -1],
    ['img007', 'img7', -1],
    ['img7', 'img007', 1],
    ['A', 'a', -1],
    ['same', 'same', 0],
    ['', 'a', -1],
    ['9', 'a', -1],
    ['a', '9', 1],
    ['file', 'file.txt', -1],
    ['v1.2', 'v1.10', -1],
    ['x12345678901234567891a', 'x12345678901234567890b', 1],
    ['Écrire', 'écrire2', -1],
    ['part 2b', 'part 2', 1],
  ];
  for (const [a, b, expected] of cases) eq(sign(a, b), expected, `compare ${a} with ${b}`);
  const list = ['file10.txt', 'File2.txt', 'file1.txt', 'file02.txt', 'file2.txt', 'a', '10', '9'];
  eq(
    [...list].sort(naturalCompare),
    ['9', '10', 'a', 'file1.txt', 'File2.txt', 'file02.txt', 'file2.txt', 'file10.txt'],
    'sorted list',
  );
}
