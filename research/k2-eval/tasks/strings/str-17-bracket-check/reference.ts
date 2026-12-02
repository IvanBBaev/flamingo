type Open = { char: string; line: number; column: number };

const CLOSER_OF: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

export function checkBrackets(source: string): string[] {
  const problems: string[] = [];
  const stack: Open[] = [];
  let line = 1;
  let column = 1;
  let i = 0;
  const advance = (): void => {
    if (source.charAt(i) === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    i += 1;
  };
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === '/' && next === '/') {
      while (i < source.length && source.charAt(i) !== '\n') advance();
    } else if (c === '/' && next === '*') {
      advance();
      advance();
      while (i < source.length && !(source.charAt(i) === '*' && source.charAt(i + 1) === '/')) {
        advance();
      }
      if (i < source.length) {
        advance();
        advance();
      }
    } else if (c === "'" || c === '"') {
      advance();
      while (i < source.length) {
        const d = source.charAt(i);
        if (d === '\n') break;
        if (d === c) {
          advance();
          break;
        }
        if (d === '\\' && i + 1 < source.length && source.charAt(i + 1) !== '\n') advance();
        advance();
      }
    } else if (c === '(' || c === '[' || c === '{') {
      stack.push({ char: c, line, column });
      advance();
    } else if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop();
      if (top === undefined) {
        problems.push(`unexpected '${c}' at ${line}:${column}`);
      } else if (CLOSER_OF[top.char] !== c) {
        problems.push(
          `mismatched '${c}' at ${line}:${column}, expected '${CLOSER_OF[top.char] ?? ''}' to close '${top.char}' from ${top.line}:${top.column}`,
        );
      }
      advance();
    } else {
      advance();
    }
  }
  for (const open of stack) {
    problems.push(`unclosed '${open.char}' from ${open.line}:${open.column}`);
  }
  return problems;
}
