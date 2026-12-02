import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-04-csv',
  title: 'CSV with quoted fields',
  category: 'parsing',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseCsv'],
  signature: 'export function parseCsv(text: string): string[][];',
  prompt: `Implement \`parseCsv(text)\`, which parses comma-separated text into records (arrays
of field strings).

- Fields are separated by \`,\`. Records are separated by a line break, which is either
  \`\\r\\n\` or \`\\n\`.
- A field that starts with \`"\` is quoted: it runs until the matching closing \`"\`, and may
  contain commas, \`\\r\`, \`\\n\` and doubled quotes \`""\` (each standing for one \`"\`). The
  quotes themselves are not part of the value. After the closing quote the next character
  must be \`,\`, a line break or the end of input; anything else throws an \`Error\`.
- In a field that does not start with \`"\`, a \`"\` is an ordinary character. Unquoted fields
  are not trimmed.
- An unterminated quoted field throws an \`Error\`.
- Empty input gives \`[]\`. One line break at the very end of the input does not start a new
  record; an empty line elsewhere is a record with one empty field (\`['']\`).
- Records may have different numbers of fields.`,
};

type Parse = (text: string) => string[][];

export async function check(mod: CandidateModule): Promise<void> {
  const parse = fn<Parse>(mod, 'parseCsv');
  eq(
    parse('a,b,c\n1,2,3'),
    [
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ],
    'plain',
  );
  eq(
    parse('a,b\n1,2\n'),
    [
      ['a', 'b'],
      ['1', '2'],
    ],
    'trailing line break',
  );
  eq(
    parse('a,b\r\n1,2\r\n'),
    [
      ['a', 'b'],
      ['1', '2'],
    ],
    'crlf',
  );
  eq(parse(''), [], 'empty input');
  eq(parse('"x, y","say ""hi""",z'), [['x, y', 'say "hi"', 'z']], 'quoted comma and quotes');
  eq(
    parse('"line1\nline2",b\nc,d'),
    [
      ['line1\nline2', 'b'],
      ['c', 'd'],
    ],
    'quoted newline',
  );
  eq(
    parse('a,,b,\n,'),
    [
      ['a', '', 'b', ''],
      ['', ''],
    ],
    'empty fields',
  );
  eq(parse('a\n\nb'), [['a'], [''], ['b']], 'empty middle line');
  eq(parse('5" disk, x'), [['5" disk', ' x']], 'quote inside unquoted field');
  eq(parse('""'), [['']], 'empty quoted field');
  eq(parse('a\n'), [['a']], 'single record with break');
  await throwsErr(() => parse('"open,field'), 'unterminated');
  await throwsErr(() => parse('"ab"c,d'), 'text after closing quote');
}
