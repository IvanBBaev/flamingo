import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-12-line-diff',
  title: 'Line diff with a fixed tie-breaking rule',
  category: 'algorithms',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['diffLines'],
  signature: `export type DiffOp = { op: 'keep' | 'del' | 'add'; line: string };
export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[];`,
  prompt: `Implement \`diffLines(a, b)\` for a config-review tool. It turns the old lines \`a\` into
the new lines \`b\` using a longest common subsequence, with an exact tie-breaking rule so
that output is reproducible.

Let \`L(i, j)\` be the length of the longest common subsequence of \`a.slice(i)\` and
\`b.slice(j)\` (lines compared with \`===\`). Start with \`i = 0, j = 0\` and repeat until
\`i === a.length\` and \`j === b.length\`:

1. If \`i < a.length\`, \`j < b.length\` and \`a[i] === b[j]\`: emit
   \`{ op: 'keep', line: a[i] }\` and advance both \`i\` and \`j\`.
2. Otherwise, if \`i < a.length\` and (\`j === b.length\` or \`L(i + 1, j) >= L(i, j + 1)\`):
   emit \`{ op: 'del', line: a[i] }\` and advance \`i\`.
3. Otherwise emit \`{ op: 'add', line: b[j] }\` and advance \`j\`.

Return the emitted operations in order. Each operation is a plain object with exactly the
properties \`op\` and \`line\`. Inputs of up to a few hundred lines must finish quickly.`,
};

type DiffOp = { op: 'keep' | 'del' | 'add'; line: string };
type DiffLines = (a: readonly string[], b: readonly string[]) => DiffOp[];

function oracle(a: readonly string[], b: readonly string[]): DiffOp[] {
  const w = b.length + 1;
  const table = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * w + j] =
        a[i] === b[j]
          ? (table[(i + 1) * w + j + 1] as number) + 1
          : Math.max(table[(i + 1) * w + j] as number, table[i * w + j + 1] as number);
    }
  }
  const out: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ op: 'keep', line: a[i] as string });
      i += 1;
      j += 1;
    } else if (
      i < a.length &&
      (j === b.length || (table[(i + 1) * w + j] as number) >= (table[i * w + j + 1] as number))
    ) {
      out.push({ op: 'del', line: a[i] as string });
      i += 1;
    } else {
      out.push({ op: 'add', line: b[j] as string });
      j += 1;
    }
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const diffLines = fn<DiffLines>(mod, 'diffLines');
  eq(
    diffLines(['x', 'y'], ['y', 'x']),
    [
      { op: 'del', line: 'x' },
      { op: 'keep', line: 'y' },
      { op: 'add', line: 'x' },
    ],
    'swap prefers delete on ties',
  );
  eq(
    diffLines(['port=80', 'host=a', 'debug=0'], ['port=80', 'host=b', 'debug=0']),
    [
      { op: 'keep', line: 'port=80' },
      { op: 'del', line: 'host=a' },
      { op: 'add', line: 'host=b' },
      { op: 'keep', line: 'debug=0' },
    ],
    'changed line',
  );
  eq(diffLines([], []), [], 'both empty');
  eq(diffLines([], ['a']), [{ op: 'add', line: 'a' }], 'only additions');
  eq(diffLines(['a'], []), [{ op: 'del', line: 'a' }], 'only deletions');
  const next = rng(1212);
  const pick = (): string => ['a', 'b', 'c', 'd'][randInt(next, 0, 3)] as string;
  for (let round = 0; round < 40; round += 1) {
    const a = Array.from({ length: randInt(next, 0, 14) }, pick);
    const b = Array.from({ length: randInt(next, 0, 14) }, pick);
    eq(diffLines(a, b), oracle(a, b), `random lines ${round}`);
  }
  const bigA = Array.from({ length: 400 }, pick);
  const bigB = Array.from({ length: 400 }, pick);
  eq(diffLines(bigA, bigB), oracle(bigA, bigB), '400 lines each');
}
