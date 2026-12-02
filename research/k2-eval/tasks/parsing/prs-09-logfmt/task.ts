import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-09-logfmt',
  title: 'Key-value log line parser',
  category: 'parsing',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseLogLine'],
  signature: 'export function parseLogLine(line: string): Record<string, string | true>;',
  prompt: `Implement \`parseLogLine(line)\`, which parses one structured log line made of
\`key=value\` pairs separated by one or more spaces, and returns a plain object.

- Leading and trailing spaces are ignored. Only the space character separates pairs.
- A key is one or more characters from \`A-Z a-z 0-9 _ . -\`.
- \`key\` on its own (no \`=\`) maps to \`true\`. \`key=\` followed by a space or the end of the
  line maps to the empty string.
- An unquoted value is every character up to the next space or the end of the line. It must
  not contain \`"\` or \`=\`.
- A quoted value starts with \`"\` right after the \`=\` and ends at the next unescaped \`"\`.
  Inside it, \`\\"\` means \`"\`, \`\\\\\` means one backslash and \`\\n\` means a newline
  character; a backslash followed by anything else is an error. The closing quote must be
  followed by a space or the end of the line.
- If a key appears more than once, the last value wins.
- An empty or all-space line gives \`{}\`.

Throw an \`Error\` for: an invalid key (including an empty one, as in \`=x\`), an unterminated
quoted value, an unknown escape, text right after a closing quote, or \`"\` or \`=\` inside an
unquoted value.`,
};

type Parse = (line: string) => Record<string, string | true>;

export async function check(mod: CandidateModule): Promise<void> {
  const parse = fn<Parse>(mod, 'parseLogLine');
  eq(
    parse('level=info msg=started port=8080'),
    { level: 'info', msg: 'started', port: '8080' },
    'plain pairs',
  );
  eq(parse('  a=1   b=2  '), { a: '1', b: '2' }, 'extra spaces');
  eq(
    parse('debug user.id=7 trace-id='),
    { debug: true, 'user.id': '7', 'trace-id': '' },
    'flag and empty',
  );
  eq(parse('msg="disk full" code=E_1'), { msg: 'disk full', code: 'E_1' }, 'quoted with space');
  eq(parse('q="say \\"hi\\""'), { q: 'say "hi"' }, 'escaped quote');
  eq(parse('path="C:\\\\dir\\\\" next=1'), { path: 'C:\\dir\\', next: '1' }, 'trailing backslash');
  eq(parse('text="a\\nb"'), { text: 'a\nb' }, 'newline escape');
  eq(parse('empty="" x=1'), { empty: '', x: '1' }, 'empty quoted');
  eq(parse('a=1 a=2 a'), { a: true }, 'last wins');
  eq(parse('url=http://h/p?x'), { url: 'http://h/p?x' }, 'unquoted punctuation');
  eq(parse(''), {}, 'empty line');
  eq(parse('   '), {}, 'blank line');
  const bad = [
    'msg="open',
    'msg="a\\tb"',
    'msg="a"b',
    'a=b"c',
    'a=b=c',
    '=x',
    'k!y=1',
    'path="C:\\\\dir\\\\',
  ];
  for (const line of bad) {
    await throwsErr(() => parse(line), `rejects ${JSON.stringify(line)}`);
  }
}
