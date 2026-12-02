import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'str-17-bracket-check',
  title: 'Bracket balance report with positions',
  category: 'strings',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['checkBrackets'],
  signature: 'export function checkBrackets(source: string): string[];',
  prompt: `Implement \`checkBrackets(source)\`, which checks that the brackets \`()\`, \`[]\` and \`{}\` in a
piece of C-like source text are balanced and returns a list of problem messages (an empty array
when everything is balanced).

Positions are \`line:column\`, both 1-based. Lines are separated by \`\\n\`; the column counts
UTF-16 code units (a JavaScript string index), so a character outside the BMP takes two columns.

Scan from left to right. Brackets are ignored inside:

- line comments: from \`//\` up to (not including) the next \`\\n\` or the end of the text;
- block comments: from \`/*\` up to and including the next \`*/\`, or to the end of the text if
  there is none (they may span lines);
- string literals: from \`'\` or \`"\` up to and including the next unescaped quote of the same
  kind. Inside a string a backslash escapes the next character (so \`\\"\` and \`\\\\\` do not
  end anything), unless that next character is \`\\n\`. A string also ends, unterminated, just
  before a \`\\n\` or at the end of the text. Comment markers inside strings mean nothing, and
  quotes inside comments mean nothing.

Outside those, keep a stack of opening brackets with their positions:

- An opening bracket is pushed.
- A closing bracket when the stack is empty adds \`unexpected 'C' at L:C\` and is otherwise
  ignored.
- A closing bracket that matches the top of the stack pops it.
- A closing bracket that does not match the top of the stack adds
  \`mismatched 'C' at L:C, expected 'X' to close 'O' from L:C\` (where \`X\` is the closer that
  \`O\` needs and the second position is where \`O\` was opened) and still pops the top.

Messages are added in scan order. After the scan, add \`unclosed 'O' from L:C\` for every
bracket left on the stack, from the bottom of the stack (opened earliest) to the top.

Example: \`checkBrackets('([)]')\` returns
\`["mismatched ')' at 1:3, expected ']' to close '[' from 1:2", "mismatched ']' at 1:4, expected ')' to close '(' from 1:1"]\`.`,
};

type Check = (source: string) => string[];

const CLOSER: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

function plainBrackets(source: string): string[] {
  const out: string[] = [];
  const stack: { char: string; at: string }[] = [];
  let line = 1;
  let column = 1;
  for (const char of source) {
    const at = `${line}:${column}`;
    if (char === '\n') {
      line += 1;
      column = 0;
    } else if (CLOSER[char] !== undefined) {
      stack.push({ char, at });
    } else if (char === ')' || char === ']' || char === '}') {
      const top = stack.pop();
      if (top === undefined) out.push(`unexpected '${char}' at ${at}`);
      else if (CLOSER[top.char] !== char) {
        out.push(
          `mismatched '${char}' at ${at}, expected '${CLOSER[top.char] ?? ''}' to close '${top.char}' from ${top.at}`,
        );
      }
    }
    column += 1;
  }
  for (const open of stack) out.push(`unclosed '${open.char}' from ${open.at}`);
  return out;
}

export function check(mod: CandidateModule): void {
  const checkBrackets = fn<Check>(mod, 'checkBrackets');
  const cases: [string, string[]][] = [
    ['f(a[1], {b: 2})', []],
    ['', []],
    ['a)b', ["unexpected ')' at 1:2"]],
    ['(]', ["mismatched ']' at 1:2, expected ')' to close '(' from 1:1"]],
    [
      '([)]',
      [
        "mismatched ')' at 1:3, expected ']' to close '[' from 1:2",
        "mismatched ']' at 1:4, expected ')' to close '(' from 1:1",
      ],
    ],
    [
      'x = {\n  y: [1, 2,\n}\n',
      ["mismatched '}' at 3:1, expected ']' to close '[' from 2:6", "unclosed '{' from 1:5"],
    ],
    ['(()', ["unclosed '(' from 1:1"]],
    ['{\n  (\n[', ["unclosed '{' from 1:1", "unclosed '(' from 2:3", "unclosed '[' from 3:1"]],
    [')(', ["unexpected ')' at 1:1", "unclosed '(' from 1:2"]],
    ['a ") ]" b', []],
    ['c(\'(\', "[")', []],
    ['say("a\\"(")', []],
    ["q('\\\\')", []],
    ["q('it\\'s (')", []],
    ['x("a\\\\"(', ["unclosed '(' from 1:2", "unclosed '(' from 1:8"]],
    ['"open ( \nnext)', ["unexpected ')' at 2:5"]],
    ['// ) ] }\n(x)', []],
    ['"//" (', ["unclosed '(' from 1:6"]],
    ["/* it's ( */ )", ["unexpected ')' at 1:14"]],
    ['/* ( [ */ }', ["unexpected '}' at 1:11"]],
    ['/* ) \n ( */ (', ["unclosed '(' from 2:7"]],
    ['a / b * (c) /* ]', []],
    ['\u{1F600}(]', ["mismatched ']' at 1:4, expected ')' to close '(' from 1:3"]],
    ['"\\', []],
  ];
  for (const [source, expected] of cases) {
    eq(checkBrackets(source), expected, JSON.stringify(source));
  }

  const next = rng(1717);
  const alphabet = '()[]{}a \n';
  for (let n = 0; n < 300; n += 1) {
    let source = '';
    const length = randInt(next, 0, 24);
    for (let k = 0; k < length; k += 1)
      source += alphabet.charAt(randInt(next, 0, alphabet.length - 1));
    eq(checkBrackets(source), plainBrackets(source), `random ${JSON.stringify(source)}`);
  }
}
