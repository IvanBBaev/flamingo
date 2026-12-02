import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-03-ini-config',
  title: 'Sectioned key = value config',
  category: 'parsing',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseConfig'],
  signature: 'export function parseConfig(text: string): Record<string, Record<string, string>>;',
  prompt: `Implement \`parseConfig(text)\`, which parses a small sectioned config format into
\`{ [section]: { [key]: value } }\` (plain objects).

- Lines are separated by \`\\n\`; a trailing \`\\r\` on a line is removed. Each line is then
  trimmed of spaces and tabs at both ends.
- An empty line is skipped. A line starting with \`#\` or \`;\` is a comment and is skipped.
- A line starting with \`[\` and ending with \`]\` is a section header; the name is the text
  between the brackets, trimmed, and must not be empty. A header makes the section exist in
  the result (even if it gets no keys). A repeated header continues the same section.
- Any other line containing \`=\` is an entry: it is split at its first \`=\`; the key is the
  trimmed left part and must not be empty; the value is the trimmed right part (it may be
  empty and may contain further \`=\` characters). There are no inline comments.
- Entries before the first header go to the section \`''\`, which exists in the result only
  if it gets at least one entry. A key set twice in a section keeps the last value.
- Any other line (or an empty section name or key) throws an \`Error\` whose message contains
  \`line N\`, where N is the 1-based line number.`,
};

type Parse = (text: string) => Record<string, Record<string, string>>;

export async function check(mod: CandidateModule): Promise<void> {
  const parse = fn<Parse>(mod, 'parseConfig');
  const text = [
    '# global settings',
    'name = demo',
    '',
    '[server]',
    '  host = example.local  ',
    'url = http://x/?a=1&b=2',
    '; comment',
    'empty =',
    '[ client ]',
    'retries=3',
    '[server]',
    'host = other.local',
    '[unused]',
  ].join('\r\n');
  eq(
    parse(text),
    {
      '': { name: 'demo' },
      server: { host: 'other.local', url: 'http://x/?a=1&b=2', empty: '' },
      client: { retries: '3' },
      unused: {},
    },
    'full document',
  );
  eq(parse('[a]\nk = v # not a comment'), { a: { k: 'v # not a comment' } }, 'no inline comments');
  eq(parse('\n\n# only comments\n'), {}, 'no entries');
  eq(parse('\t[s]\t\n\tk\t=\tv\t'), { s: { k: 'v' } }, 'tabs trimmed');
  await throwsErr(() => parse('[a]\nk = v\njust text'), 'stray line', /line 3/);
  await throwsErr(() => parse('a = 1\n[ ]'), 'empty section', /line 2/);
  await throwsErr(() => parse('\n\n\n = value'), 'empty key', /line 4/);
}
