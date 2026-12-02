import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-10-grapheme-reverse',
  title: 'Reverse text by user-perceived characters',
  category: 'strings',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['reverseText'],
  signature: 'export function reverseText(text: string): string;',
  prompt: `Implement \`reverseText(text)\`, which reverses a string by user-perceived characters
(extended grapheme clusters), so that a letter keeps its combining accents, an emoji keeps its
skin-tone modifier and joiners, a flag stays one flag, and \`\\r\\n\` stays \`\\r\\n\`. The
grapheme clusters are exactly those produced by
\`new Intl.Segmenter(undefined, { granularity: 'grapheme' })\`. The empty string gives \`''\`.`,
};

type Reverse = (text: string) => string;

export function check(mod: CandidateModule): void {
  const reverseText = fn<Reverse>(mod, 'reverseText');
  eq(reverseText('abc'), 'cba', 'ascii');
  eq(reverseText(''), '', 'empty');
  eq(reverseText('éa'), 'aé', 'combining accent stays');
  eq(reverseText('👍🏽ok'), 'ko👍🏽', 'skin tone stays');
  eq(reverseText('🇧🇬🇯🇵'), '🇯🇵🇧🇬', 'flags stay whole');
  eq(reverseText('a\r\nb'), 'b\r\na', 'CRLF stays');
  eq(reverseText('x👩‍💻y'), 'y👩‍💻x', 'joiner sequence stays');
  eq(reverseText('𝔘𝔫𝔦'), '𝔦𝔫𝔘', 'astral letters');
}
