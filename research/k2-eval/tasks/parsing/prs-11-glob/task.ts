import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-11-glob',
  title: 'Path glob matcher',
  category: 'parsing',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['matchGlob'],
  signature: 'export function matchGlob(pattern: string, path: string): boolean;',
  prompt: `Implement \`matchGlob(pattern, path)\`, which reports whether a \`/\`-separated path
matches a glob pattern. Both strings are split on \`/\` into segments (an empty string
is one empty segment; \`a//b\` has an empty middle segment). Segments are matched in order and the whole
path must be consumed.

- A pattern segment that is exactly \`**\` matches zero or more whole path segments.
- Any other pattern segment matches exactly one path segment, character by character:
  - \`*\` matches zero or more characters;
  - \`?\` matches exactly one character;
  - \`[...]\` matches one character from a set. The set lists single characters and ranges
    such as \`a-z\` (inclusive, by UTF-16 code unit). A set that starts with \`!\` is negated.
    A \`]\` right after \`[\` or \`[!\` is a literal member, and a \`-\` that is first or last
    in the set is literal. A \`[\` with no closing \`]\` in the same segment is an ordinary
    character.
  - Every other character matches itself (case-sensitive).
- \`**\` inside a longer segment (as in \`a**b\`) is just two \`*\` wildcards.

Patterns are at most 20 segments and paths at most 30 segments, each segment at most 40
characters; the function must still answer quickly for every such input.`,
};

type Match = (pattern: string, path: string) => boolean;

/** Oracle: a direct memoised matcher, independent of the candidate. */
function charSetMatch(seg: string, at: number, ch: string): { ok: boolean; next: number } | null {
  let i = at + 1;
  let negate = false;
  if (seg[i] === '!') {
    negate = true;
    i += 1;
  }
  const start = i;
  let found = false;
  while (i < seg.length && (seg[i] !== ']' || i === start)) {
    const lo = seg[i] ?? '';
    if (seg[i + 1] === '-' && i + 2 < seg.length && seg[i + 2] !== ']') {
      const hi = seg[i + 2] ?? '';
      if (ch >= lo && ch <= hi) found = true;
      i += 3;
    } else {
      if (ch === lo) found = true;
      i += 1;
    }
  }
  if (i >= seg.length) return null;
  return { ok: found !== negate, next: i + 1 };
}

function segMatch(seg: string, text: string): boolean {
  const memo = new Map<number, boolean>();
  const go = (p: number, t: number): boolean => {
    const key = p * 64 + t;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let result: boolean;
    if (p === seg.length) result = t === text.length;
    else if (seg[p] === '*') result = go(p + 1, t) || (t < text.length && go(p, t + 1));
    else if (t === text.length) result = false;
    else if (seg[p] === '?') result = go(p + 1, t + 1);
    else if (seg[p] === '[') {
      const set = charSetMatch(seg, p, text[t] ?? '');
      if (set === null) result = text[t] === '[' && go(p + 1, t + 1);
      else result = set.ok && go(set.next, t + 1);
    } else result = seg[p] === text[t] && go(p + 1, t + 1);
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

function oracle(pattern: string, path: string): boolean {
  const ps = pattern.split('/');
  const ts = path.split('/');
  const memo = new Map<number, boolean>();
  const go = (p: number, t: number): boolean => {
    const key = p * 64 + t;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let result: boolean;
    if (p === ps.length) result = t === ts.length;
    else if (ps[p] === '**') result = go(p + 1, t) || (t < ts.length && go(p, t + 1));
    else result = t < ts.length && segMatch(ps[p] ?? '', ts[t] ?? '') && go(p + 1, t + 1);
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

const CASES: readonly (readonly [string, string, boolean])[] = [
  ['src/*.ts', 'src/main.ts', true],
  ['src/*.ts', 'src/lib/main.ts', false],
  ['src/**/*.ts', 'src/main.ts', true],
  ['src/**/*.ts', 'src/a/b/c.ts', true],
  ['src/**', 'src', true],
  ['**', '', true],
  ['**', 'a/b/c', true],
  ['a/**/b', 'a/b', true],
  ['a/**/b', 'a/x/y/b', true],
  ['a/**/b', 'a/x/y/c', false],
  ['**/x/**', 'x', true],
  ['*', '', true],
  ['*', 'a/b', false],
  ['a?c', 'abc', true],
  ['a?c', 'ac', false],
  ['*ab', 'aab', true],
  ['*a*b*c*', 'xaybzc', true],
  ['*a*b*c*', 'xaycb', false],
  ['[a-c]x', 'bx', true],
  ['[a-c]x', 'dx', false],
  ['[!a-c]x', 'dx', true],
  ['[!a-c]x', 'ax', false],
  ['[]]', ']', true],
  ['[!]]', 'a', true],
  ['[a-]', '-', true],
  ['[-a]', '-', true],
  ['[ab', '[ab', true],
  ['[ab', 'a', false],
  ['a**b', 'axyb', true],
  ['a**b', 'ax/yb', false],
  ['a//b', 'a//b', true],
  ['a/*/b', 'a//b', true],
  ['Readme.md', 'readme.md', false],
  ['x/**/**/y', 'x/y', true],
];

export function check(mod: CandidateModule): void {
  const match = fn<Match>(mod, 'matchGlob');
  for (const [pattern, path, expected] of CASES) {
    eq(
      match(pattern, path),
      expected,
      `matchGlob(${JSON.stringify(pattern)}, ${JSON.stringify(path)})`,
    );
  }
  const deep = `${'**/'.repeat(19)}z`;
  const longPath = `${'a/'.repeat(29)}b`;
  eq(match(deep, longPath), false, 'many ** segments do not explode');
  const star = '*a'.repeat(15);
  eq(match(star, 'a'.repeat(30) + 'b'), false, 'many * do not explode');
  const next = rng(1107);
  const alphabet = ['a', 'b', '?', '*', '[ab]', '[!a]'];
  for (let n = 0; n < 300; n += 1) {
    const segs: string[] = [];
    for (let s = randInt(next, 1, 4); s > 0; s -= 1) {
      if (randInt(next, 0, 5) === 0) segs.push('**');
      else {
        let seg = '';
        for (let c = randInt(next, 0, 3); c > 0; c -= 1) seg += alphabet[randInt(next, 0, 5)];
        segs.push(seg);
      }
    }
    const parts: string[] = [];
    for (let s = randInt(next, 1, 4); s > 0; s -= 1) {
      let seg = '';
      for (let c = randInt(next, 0, 3); c > 0; c -= 1) seg += randInt(next, 0, 1) ? 'a' : 'b';
      parts.push(seg);
    }
    const pattern = segs.join('/');
    const path = parts.join('/');
    eq(
      match(pattern, path),
      oracle(pattern, path),
      `random ${JSON.stringify(pattern)} vs ${JSON.stringify(path)}`,
    );
  }
}
