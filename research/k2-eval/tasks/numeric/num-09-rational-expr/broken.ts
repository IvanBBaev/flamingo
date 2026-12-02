// Near miss: binary operators are parsed right-associatively.
type Fraction = { n: bigint; d: bigint };

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function make(n: bigint, d: bigint): Fraction {
  if (d === 0n) throw new RangeError('division by zero');
  const sign = d < 0n ? -1n : 1n;
  const g = gcd(n, d) || 1n;
  return { n: (sign * n) / g, d: (sign * d) / g };
}

export function evalRational(expr: string): string {
  const tokens = expr.match(/\d+|\S/g) ?? [];
  let pos = 0;
  const peek = (): string | undefined => tokens[pos];
  const take = (): string => {
    const token = tokens[pos];
    if (token === undefined) throw new SyntaxError('unexpected end of input');
    pos += 1;
    return token;
  };

  const primary = (): Fraction => {
    const token = take();
    if (/^\d+$/.test(token)) return make(BigInt(token), 1n);
    if (token === '(') {
      const value = sum();
      if (take() !== ')') throw new SyntaxError('expected )');
      return value;
    }
    throw new SyntaxError(`unexpected token: ${token}`);
  };
  const unary = (): Fraction => {
    if (peek() === '-') {
      pos += 1;
      const value = unary();
      return make(-value.n, value.d);
    }
    return primary();
  };
  const product = (): Fraction => {
    const left = unary();
    if (peek() !== '*' && peek() !== '/') return left;
    const op = take();
    const right = product();
    return op === '*'
      ? make(left.n * right.n, left.d * right.d)
      : make(left.n * right.d, left.d * right.n);
  };
  function sum(): Fraction {
    const left = product();
    if (peek() !== '+' && peek() !== '-') return left;
    const op = take();
    const right = sum();
    const n =
      op === '+' ? left.n * right.d + right.n * left.d : left.n * right.d - right.n * left.d;
    return make(n, left.d * right.d);
  }

  const result = sum();
  if (pos !== tokens.length) throw new SyntaxError('unexpected trailing input');
  return result.d === 1n ? result.n.toString() : `${result.n}/${result.d}`;
}
