// Near miss: '^' is left-associative and its right operand cannot carry a unary sign.
export function evaluate(expression: string): number {
  const tokens = expression.match(/\d+(?:\.\d+)?|[-+*/%^()]|\S/g) ?? [];
  let pos = 0;
  const peek = (): string | undefined => tokens[pos];
  const fail = (): never => {
    throw new SyntaxError(`unexpected token at ${pos}: ${String(peek())}`);
  };
  const isNumber = (token: string | undefined): boolean =>
    token !== undefined && /^\d+(?:\.\d+)?$/.test(token);
  if (/\d\.(?!\d)|(?<!\d)\.\d/.test(expression)) fail();

  const primary = (): number => {
    const token = peek();
    if (isNumber(token)) {
      pos += 1;
      return Number(token);
    }
    if (token === '(') {
      pos += 1;
      const value = expr();
      if (peek() !== ')') fail();
      pos += 1;
      return value;
    }
    return fail();
  };
  const power = (): number => {
    let value = primary();
    while (peek() === '^') {
      pos += 1;
      value = Math.pow(value, primary());
    }
    return value;
  };
  const unary = (): number => {
    const token = peek();
    if (token === '-' || token === '+') {
      pos += 1;
      const value = unary();
      return token === '-' ? -value : value;
    }
    return power();
  };
  const term = (): number => {
    let value = unary();
    for (let op = peek(); op === '*' || op === '/' || op === '%'; op = peek()) {
      pos += 1;
      const right = unary();
      value = op === '*' ? value * right : op === '/' ? value / right : value % right;
    }
    return value;
  };
  const expr = (): number => {
    let value = term();
    for (let op = peek(); op === '+' || op === '-'; op = peek()) {
      pos += 1;
      const right = term();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };

  const result = expr();
  if (pos !== tokens.length) fail();
  return result;
}
