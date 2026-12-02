import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-09-visible-width',
  title: 'Visible width of terminal text',
  category: 'strings',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['visibleWidth'],
  signature: 'export function visibleWidth(text: string): number;',
  prompt: `Implement \`visibleWidth(text)\`, the number of columns a string occupies in a terminal,
under these simplified rules:

1. First remove every ANSI CSI escape sequence: ESC (U+001B), then \`[\`, then zero or more
   parameter bytes in U+0030..U+003F, then zero or more intermediate bytes in U+0020..U+002F,
   then one final byte in U+0040..U+007E.
2. Then count the remaining Unicode code points (not UTF-16 code units), where these count 0:
   - C0 control characters U+0000..U+001F and DEL U+007F;
   - combining marks, i.e. characters matching \`/\\p{M}/u\` (this includes variation selectors);
   - the zero-width joiner U+200D.
   Every other code point counts 1 (wide characters are not special).`,
};

type Width = (text: string) => number;

export function check(mod: CandidateModule): void {
  const visibleWidth = fn<Width>(mod, 'visibleWidth');
  eq(visibleWidth('hello'), 5, 'plain');
  eq(visibleWidth(''), 0, 'empty');
  eq(visibleWidth('\u001b[31mred\u001b[0m'), 3, 'colour codes');
  eq(visibleWidth('\u001b[1;38;5;208mX\u001b[m'), 1, 'long SGR and empty params');
  eq(visibleWidth('\u001b[2K\rdone'), 4, 'erase line and carriage return');
  eq(visibleWidth('\u001b[?25l'), 0, 'private parameter byte');
  eq(visibleWidth('é'), 1, 'precomposed');
  eq(visibleWidth('é'), 1, 'combining accent');
  eq(visibleWidth('😀'), 1, 'astral code point');
  eq(visibleWidth('👩‍💻'), 2, 'zero-width joiner');
  eq(visibleWidth('❤️'), 1, 'variation selector');
  eq(visibleWidth('a\tb\u007f'), 2, 'tab and DEL');
  eq(visibleWidth('\u001b[32m𝔘𝔫𝔦\u001b[39m ok'), 6, 'mixed');
}
