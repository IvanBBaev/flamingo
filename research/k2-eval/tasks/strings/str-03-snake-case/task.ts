import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-03-snake-case',
  title: 'Identifier to snake_case with acronyms',
  category: 'strings',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['toSnakeCase'],
  signature: 'export function toSnakeCase(identifier: string): string;',
  prompt: `Implement \`toSnakeCase(identifier)\` for ASCII identifiers in any common style (camelCase,
PascalCase, kebab-case, dotted, spaced, already snake_case).

- Every character that is not an ASCII letter or digit is a separator: it is dropped and ends
  the current word.
- Within a run of letters and digits, a new word starts at character \`c\` (with previous
  character \`p\`) when either:
  1. \`p\` is a lower-case letter or a digit and \`c\` is an upper-case letter; or
  2. \`p\` and \`c\` are both upper-case letters and the character after \`c\` exists and is a
     lower-case letter (so an acronym ends before the capital that starts the next word).
- Digits never start a word on their own; they stay with the word before them.
- Empty words are dropped. Lower-case every word and join the words with \`_\`.

Examples: \`parseHTTPResponse\` -> \`parse_http_response\`, \`v2Api\` -> \`v2_api\`.`,
};

type Snake = (identifier: string) => string;

export function check(mod: CandidateModule): void {
  const toSnakeCase = fn<Snake>(mod, 'toSnakeCase');
  const cases: [string, string][] = [
    ['parseHTTPResponse', 'parse_http_response'],
    ['XMLHttpRequest', 'xml_http_request'],
    ['userID', 'user_id'],
    ['IOError', 'io_error'],
    ['utf8Decoder', 'utf8_decoder'],
    ['v2Api', 'v2_api'],
    ['base64URLEncode', 'base64_url_encode'],
    ['already_snake_case', 'already_snake_case'],
    ['  Leading--and__trailing  ', 'leading_and_trailing'],
    ['kebab-case.with.dots', 'kebab_case_with_dots'],
    ['ABC', 'abc'],
    ['getX', 'get_x'],
    ['A', 'a'],
    ['', ''],
    ['__', ''],
  ];
  for (const [input, expected] of cases) eq(toSnakeCase(input), expected, input);
}
