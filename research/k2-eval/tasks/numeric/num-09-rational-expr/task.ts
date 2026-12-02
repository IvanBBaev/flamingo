import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-09-rational-expr',
  title: 'Exact rational arithmetic expressions',
  category: 'numeric',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['evalRational'],
  signature: 'export function evalRational(expr: string): string;',
  prompt: `Implement \`evalRational(expr)\`, which evaluates an arithmetic expression exactly over the
rational numbers (use \`bigint\`; integers can be arbitrarily large) and returns the result as a
reduced fraction.

Syntax (spaces, tabs and newlines between tokens are ignored):

\`\`\`
expr    = term (('+' | '-') term)*
term    = unary (('*' | '/') unary)*
unary   = '-' unary | primary
primary = digits | '(' expr ')'
\`\`\`

\`digits\` is one or more ASCII digits (a non-negative integer literal). Binary operators are
left-associative: \`8 / 4 / 2\` is \`1\` and \`2 - 3 - 4\` is \`-5\`. Unary minus binds tighter than
\`*\` and \`/\`.

- Return \`'p'\` when the result is an integer, otherwise \`'p/q'\` with \`q > 1\`, \`gcd(|p|, q) = 1\`
  and the sign on \`p\` (\`'-3/2'\`). Zero is \`'0'\`.
- Throw a \`RangeError\` with the message \`division by zero\` when a divisor evaluates to zero.
- Throw a \`SyntaxError\` for any input that does not match the grammar: an empty input, an
  unknown character, a missing operand or parenthesis, or extra tokens after a complete
  expression.`,
};

type Evaluate = (expr: string) => string;

function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

export function check(mod: CandidateModule): void {
  const evalRational = fn<Evaluate>(mod, 'evalRational');
  const cases: [string, string][] = [
    ['1 + 2', '3'],
    ['1/3 + 1/6', '1/2'],
    ['2 - 3 - 4', '-5'],
    ['8 / 4 / 2', '1'],
    ['2 / 3 / 4', '1/6'],
    ['1 - 1/2 - 1/4', '1/4'],
    ['2 * (3 + 4) / 7', '2'],
    ['-(1/2) * -4', '2'],
    ['--3', '3'],
    ['-6/4', '-3/2'],
    ['1/-3', '-1/3'],
    ['0/5', '0'],
    ['-0', '0'],
    ['(((7)))', '7'],
    ['\t1 +\n2*3 ', '7'],
    ['007 * 1', '7'],
    ['123456789012345678901234567890 * 10', '1234567890123456789012345678900'],
    ['1/3 * 3', '1'],
    ['10 - 2 * 3 / 4 + 1', '19/2'],
  ];
  for (const [expr, expected] of cases) eq(evalRational(expr), expected, JSON.stringify(expr));
  for (const expr of ['1/0', '1 / (2 - 2)', '5 / (1/2 - 1/2)']) {
    const error = errorOf(() => evalRational(expr));
    eq(error instanceof RangeError, true, `${expr}: throws a RangeError`);
    eq(error instanceof Error ? error.message : '', 'division by zero', `${expr}: message`);
  }
  for (const expr of [
    '',
    '   ',
    '(1 + 2',
    '1 + 2)',
    '1 +',
    '1 2',
    '3 % 2',
    '* 2',
    '()',
    '1.5',
    '+1',
  ]) {
    const error = errorOf(() => evalRational(expr));
    eq(error instanceof SyntaxError, true, `${JSON.stringify(expr)}: throws a SyntaxError`);
  }
}
