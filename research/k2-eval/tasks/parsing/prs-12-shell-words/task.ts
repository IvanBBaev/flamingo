import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-12-shell-words',
  title: 'Shell-style word splitter',
  category: 'parsing',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['splitWords'],
  signature: 'export function splitWords(line: string): string[];',
  prompt: `Implement \`splitWords(line)\`, which splits a command line into words using these
shell-like quoting rules (no variables, globbing or other expansion):

- Words are separated by runs of unquoted whitespace (space, tab or newline). Leading and
  trailing whitespace produces no words, so an empty or blank line gives \`[]\`.
- Outside quotes, a backslash makes the next character literal, whatever it is (so
  \`a\\ b\` is the single word \`a b\`). A backslash as the last character of the line is an
  error.
- Inside single quotes every character is literal, including backslashes and double quotes;
  the quoted part ends at the next \`'\`.
- Inside double quotes, \`\\"\` gives \`"\` and \`\\\\\` gives one backslash; a backslash
  followed by any other character is kept as is together with that character (\`"a\\nb"\`
  gives the four characters \`a\`, backslash, \`n\`, \`b\`).
- Quoted and unquoted parts that touch with no whitespace between them join into one word
  (\`a"b c"'d'\` is the single word \`ab cd\`).
- A quoted part makes a word even when it is empty: \`''\` and \`""\` each give one empty
  word, and \`a "" b\` gives three words.

Throw an \`Error\` for an unterminated single or double quote and for a trailing backslash.`,
};

type Split = (line: string) => string[];

export async function check(mod: CandidateModule): Promise<void> {
  const split = fn<Split>(mod, 'splitWords');
  eq(split('git commit -m fix'), ['git', 'commit', '-m', 'fix'], 'plain words');
  eq(split('  a \t b\n c  '), ['a', 'b', 'c'], 'mixed whitespace');
  eq(split(''), [], 'empty line');
  eq(split(' \t '), [], 'blank line');
  eq(split('echo "hello world"'), ['echo', 'hello world'], 'double quotes');
  eq(split("echo 'it''s'"), ['echo', 'its'], 'adjacent single quotes');
  eq(split('a"b c"\'d\''), ['ab cd'], 'joined parts');
  eq(split('a\\ b c'), ['a b', 'c'], 'escaped space');
  eq(split('\\"x\\\''), ['"x\''], 'escaped quotes outside');
  eq(split('\'a\\b "c"\''), ['a\\b "c"'], 'single quotes are literal');
  eq(split('"say \\"hi\\""'), ['say "hi"'], 'escaped double quote');
  eq(split('"C:\\\\dir\\\\"'), ['C:\\dir\\'], 'escaped backslashes');
  eq(split('"a\\nb"'), ['a\\nb'], 'other escapes kept');
  eq(split("x '' y"), ['x', '', 'y'], 'empty single-quoted word');
  eq(split('a "" b'), ['a', '', 'b'], 'empty double-quoted word');
  eq(split('""'), [''], 'only an empty word');
  eq(split('""x'), ['x'], 'empty part joined');
  eq(split('"a\nb"'), ['a\nb'], 'newline inside quotes');
  await throwsErr(() => split('echo "open'), 'unterminated double quote');
  await throwsErr(() => split("echo 'open"), 'unterminated single quote');
  await throwsErr(() => split('echo "a\\"'), 'escaped closing quote');
  await throwsErr(() => split('trailing\\'), 'trailing backslash');
}
