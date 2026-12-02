import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-02-query-string',
  title: 'Query string to multi-value record',
  category: 'parsing',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseQuery'],
  signature: 'export function parseQuery(query: string): Record<string, string[]>;',
  prompt: `Implement \`parseQuery(query)\`, which parses a URL query string into a plain object
(created with \`{}\`) that maps each key to the list of its values.

- One leading \`?\` is ignored if present.
- The rest is split on \`&\`; empty segments are skipped.
- A segment is split at its first \`=\` into key and value; a segment without \`=\` has the
  value \`''\`. Later \`=\` characters belong to the value.
- Decode key and value the same way: first replace every \`+\` with a space, then
  percent-decode (\`decodeURIComponent\`). Inputs are always validly encoded.
- Values are listed in the order they appear; a key that appears several times collects all
  its values. Object keys appear in order of first appearance.
- An input without segments gives \`{}\`.`,
};

type Parse = (query: string) => Record<string, string[]>;

export function check(mod: CandidateModule): void {
  const parse = fn<Parse>(mod, 'parseQuery');
  eq(parse('a=1&b=2&a=3'), { a: ['1', '3'], b: ['2'] }, 'repeated key');
  eq(parse('?x=hello+world&y=%2B1'), { x: ['hello world'], y: ['+1'] }, 'plus and %2B');
  eq(parse('flag&e='), { flag: [''], e: [''] }, 'missing and empty value');
  eq(parse('&&a=1&'), { a: ['1'] }, 'empty segments');
  eq(parse('k=a=b'), { k: ['a=b'] }, 'first equals splits');
  eq(parse(''), {}, 'empty');
  eq(parse('?'), {}, 'only question mark');
  eq(parse('caf%C3%A9=%E2%9C%93'), { café: ['✓'] }, 'utf-8');
  eq(parse('a%20b=c%26d+e%3De'), { 'a b': ['c&d e=e'] }, 'encoded separators');
  eq(Object.keys(parse('z=1&a=2&z=3')), ['z', 'a'], 'key order');
}
