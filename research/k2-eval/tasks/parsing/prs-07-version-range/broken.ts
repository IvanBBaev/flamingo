// Near miss: treats ^0.Y.Z like ^X.Y.Z, allowing everything below 1.0.0.
type V = readonly [number, number, number];

const parse = (text: string): V => {
  const [a = 0, b = 0, c = 0] = text.split('.').map(Number);
  return [a, b, c];
};

const cmp = (x: V, y: V): number => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];

function comparator(token: string): (v: V) => boolean {
  const match = /^(>=|<=|>|<|=|~|\^)?(.+)$/.exec(token);
  const op = match?.[1] ?? '=';
  const target = parse(match?.[2] ?? '');
  const [x, y] = target;
  switch (op) {
    case '>=':
      return (v) => cmp(v, target) >= 0;
    case '<=':
      return (v) => cmp(v, target) <= 0;
    case '>':
      return (v) => cmp(v, target) > 0;
    case '<':
      return (v) => cmp(v, target) < 0;
    case '~':
      return (v) => cmp(v, target) >= 0 && cmp(v, [x, y + 1, 0]) < 0;
    case '^': {
      const upper: V = [x + 1, 0, 0];
      return (v) => cmp(v, target) >= 0 && cmp(v, upper) < 0;
    }
    default:
      return (v) => cmp(v, target) === 0;
  }
}

function alternative(text: string): (v: V) => boolean {
  const trimmed = text.trim();
  if (trimmed === '*') return () => true;
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed);
  if (hyphen !== null) {
    const low = parse(hyphen[1] ?? '');
    const high = parse(hyphen[2] ?? '');
    return (v) => cmp(v, low) >= 0 && cmp(v, high) <= 0;
  }
  const parts = trimmed.split(/\s+/).map(comparator);
  return (v) => parts.every((part) => part(v));
}

export function satisfies(version: string, range: string): boolean {
  const v = parse(version);
  return range.split('||').some((alt) => alternative(alt)(v));
}
