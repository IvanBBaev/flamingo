import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-07-suggest-spelling',
  title: 'Spelling suggestions by edit distance',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['suggest'],
  signature: `export function suggest(
  word: string,
  dictionary: readonly string[],
  maxDistance: number,
): string[];`,
  prompt: `Implement \`suggest(word, dictionary, maxDistance)\` for a "did you mean" hint in a CLI.

- The distance between two strings is the minimum number of single-character insertions,
  deletions and substitutions that turn one into the other (each costs 1; swapping two
  adjacent characters is NOT a single operation and costs 2). Characters are UTF-16 code
  units and comparison is case-sensitive.
- Return every distinct dictionary word whose distance to \`word\` is at most
  \`maxDistance\` (a non-negative integer), sorted by distance ascending, then by code-unit
  order (\`a < b\`). A word listed several times in \`dictionary\` appears once.
- Do not modify \`dictionary\`.`,
};

type Suggest = (word: string, dictionary: readonly string[], maxDistance: number) => string[];

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const sub = (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(sub, (prev[j] as number) + 1, (row[j - 1] as number) + 1));
    }
    prev = row;
  }
  return prev[b.length] as number;
}

export function check(mod: CandidateModule): void {
  const suggest = fn<Suggest>(mod, 'suggest');
  const commands = ['status', 'stash', 'start', 'stats', 'form', 'from', 'stat', 'start'];
  eq(suggest('stats', commands, 1), ['stats', 'stat', 'status'], 'distance then name');
  eq(suggest('statsu', commands, 2), ['stats', 'stash', 'stat', 'status'], 'radius 2');
  eq(suggest('from', commands, 1), ['from'], 'adjacent swap costs two');
  eq(suggest('from', commands, 2), ['from', 'form'], 'swap within radius 2');
  eq(suggest('Stat', commands, 0), [], 'case-sensitive');
  eq(suggest('', ['', 'a', 'ab'], 1), ['', 'a'], 'empty word');
  eq(suggest('x', [], 3), [], 'empty dictionary');
  const next = rng(7070);
  const letters = 'abc';
  const word = (): string => {
    let s = '';
    const n = randInt(next, 0, 6);
    for (let i = 0; i < n; i += 1) s += letters[randInt(next, 0, 2)] as string;
    return s;
  };
  for (let round = 0; round < 30; round += 1) {
    const w = word();
    const dict = Array.from({ length: randInt(next, 0, 15) }, word);
    const max = randInt(next, 0, 3);
    const want = [...new Set(dict)]
      .map((d) => ({ d, k: distance(w, d) }))
      .filter((x) => x.k <= max)
      .sort((x, y) => x.k - y.k || (x.d < y.d ? -1 : x.d > y.d ? 1 : 0))
      .map((x) => x.d);
    eq(suggest(w, dict, max), want, `random dictionary ${round}`);
  }
}
