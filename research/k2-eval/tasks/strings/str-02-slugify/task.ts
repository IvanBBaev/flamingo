import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-02-slugify',
  title: 'URL slug with a length cap',
  category: 'strings',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['slugify'],
  signature: 'export function slugify(title: string, maxLength?: number): string;',
  prompt: `Implement \`slugify(title, maxLength = 64)\`, which turns a title into a URL slug. Apply
these steps in order:

1. Normalise the text with Unicode NFKD and remove every combining mark in the range
   U+0300..U+036F (so "é" becomes "e" and the ligature "ﬁ" becomes "fi").
2. Convert to lower case.
3. Replace every maximal run of characters that are not \`a\`-\`z\` or \`0\`-\`9\` with a single
   hyphen \`-\`.
4. Remove leading and trailing hyphens.
5. If the slug is longer than \`maxLength\` characters, keep only its first \`maxLength\`
   characters, then remove any trailing hyphen again.

A title with no letters or digits gives the empty string. \`maxLength\` is an integer >= 1.`,
};

type Slugify = (title: string, maxLength?: number) => string;

export function check(mod: CandidateModule): void {
  const slugify = fn<Slugify>(mod, 'slugify');
  eq(slugify('Hello, World!'), 'hello-world', 'punctuation');
  eq(slugify('Crème Brûlée'), 'creme-brulee', 'diacritics');
  eq(slugify('  --Already--slugged--  '), 'already-slugged', 'trim hyphens');
  eq(slugify(''), '', 'empty');
  eq(slugify('!!! ???'), '', 'no letters');
  eq(slugify('Ünïcödé 2024'), 'unicode-2024', 'digits kept');
  eq(slugify('ﬁle Straße'), 'file-stra-e', 'NFKD ligature, sharp s is not a-z');
  eq(slugify('alpha beta gamma', 11), 'alpha-beta', 'cut leaves a trailing hyphen');
  eq(slugify('alpha beta', 3), 'alp', 'cut inside a word');
  eq(slugify('alpha beta', 10), 'alpha-beta', 'exact length');
  eq(slugify('x'.repeat(70)), 'x'.repeat(64), 'default cap');
}
