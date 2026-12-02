// Near miss: on an LCS tie it adds the new line first instead of deleting the old one.
export type DiffOp = { op: 'keep' | 'del' | 'add'; line: string };

export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const lcs: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  const at = (i: number, j: number): number => (lcs[i] as number[])[j] as number;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = lcs[i] as number[];
    for (let j = b.length - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ op: 'keep', line: a[i] as string });
      i += 1;
      j += 1;
    } else if (i < a.length && (j === b.length || at(i + 1, j) > at(i, j + 1))) {
      ops.push({ op: 'del', line: a[i] as string });
      i += 1;
    } else {
      ops.push({ op: 'add', line: b[j] as string });
      j += 1;
    }
  }
  return ops;
}
