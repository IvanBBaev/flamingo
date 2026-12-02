import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-08-arithmetic',
  title: 'Arithmetic evaluator with precedence',
  category: 'parsing',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['evaluate'],
  signature: 'export function evaluate(expression: string): number;',
  prompt: `Implement \`evaluate(expression)\`, which evaluates an arithmetic expression and returns
a JavaScript number. Do not use \`eval\` or \`Function\`.

Tokens: numbers (one or more decimal digits, optionally followed by \`.\` and one or more
digits; no leading \`.\`, no exponent), the operators \`+ - * / % ^\` and parentheses.
Spaces may appear between tokens.

Grammar (EBNF), which fixes precedence and associativity:

    expr    = term { ("+" | "-") term }        (left-associative)
    term    = unary { ("*" | "/" | "%") unary } (left-associative)
    unary   = ("+" | "-") unary | power
    power   = primary [ "^" unary ]            (right-associative)
    primary = number | "(" expr ")"

So \`-2^2\` is -4, \`2^3^2\` is 512 and \`2^-1\` is 0.5. \`/\` and \`%\` behave like JavaScript's
\`/\` and \`%\` (division by zero gives Infinity or NaN; it is not an error); \`^\` is
\`Math.pow\`.

Any input that does not match the grammar (empty input, unknown characters, unbalanced
parentheses, a missing operand, leftover tokens such as two numbers in a row) throws a
\`SyntaxError\`.`,
};

type Evaluate = (expression: string) => number;

function throwsSyntax(run: () => unknown, label: string): void {
  let error: unknown;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof SyntaxError, `${label}: expected a SyntaxError`);
}

export function check(mod: CandidateModule): void {
  const evaluate = fn<Evaluate>(mod, 'evaluate');
  eq(evaluate('1 + 2 * 3'), 7, 'precedence');
  eq(evaluate('(1 + 2) * 3'), 9, 'parentheses');
  eq(evaluate('10 - 4 - 3'), 3, 'left-associative minus');
  eq(evaluate('48 / 4 / 2'), 6, 'left-associative division');
  eq(evaluate('2^3^2'), 512, 'right-associative power');
  eq(evaluate('-2^2'), -4, 'unary minus below power');
  eq(evaluate('(-2)^2'), 4, 'parenthesised negative base');
  eq(evaluate('2^-1'), 0.5, 'unary in exponent');
  eq(evaluate('--3'), 3, 'double negation');
  eq(evaluate('+4 - -1'), 5, 'unary plus and minus');
  eq(evaluate('7 % 4 * 2'), 6, 'remainder left to right');
  eq(evaluate('-7 % 4'), -3, 'remainder sign');
  eq(evaluate('1.5 * 4'), 6, 'decimal');
  eq(evaluate('  ( ( 3 ) ) '), 3, 'nested and spaced');
  eq(evaluate('2 * -3 ^ 2'), -18, 'power binds tighter than unary in a term');
  eq(evaluate('1/0'), Infinity, 'division by zero');
  eq(evaluate('100 - 2^2*3 + 8/2/2'), 90, 'mixed');
  for (const bad of ['', '1 +', '(1 + 2', '1 + 2)', '2 3', '1 + * 2', '.5', '1 $ 2', '()', '3.']) {
    throwsSyntax(() => evaluate(bad), `rejects ${JSON.stringify(bad)}`);
  }
}
