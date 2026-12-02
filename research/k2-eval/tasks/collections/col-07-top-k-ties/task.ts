import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-07-top-k-ties',
  title: 'Leaderboard top k with ties included',
  category: 'collections',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['topScorers'],
  signature:
    'export function topScorers(scores: ReadonlyMap<string, number>, k: number): string[];',
  prompt: `Implement \`topScorers(scores, k)\` for a leaderboard widget. \`scores\` maps a player
name to a finite numeric score; \`k\` is an integer.

- Order players by score descending; players with equal scores are ordered by name
  ascending using plain code-unit string comparison (\`a < b\`), so \`'Bob'\` comes before
  \`'alice'\`.
- Return the names of the first \`k\` players in that order, plus every further player whose
  score equals the score of the \`k\`-th player (ties at the cut-off are never split).
- If \`k <= 0\` return \`[]\`. If \`k\` is at least the number of players, return all of them.
- Do not modify \`scores\`.`,
};

type TopScorers = (scores: ReadonlyMap<string, number>, k: number) => string[];

function oracle(scores: ReadonlyMap<string, number>, k: number): string[] {
  if (k <= 0) return [];
  const rows = [...scores].sort((a, b) =>
    b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
  if (k >= rows.length) return rows.map((r) => r[0]);
  const cut = (rows[k - 1] as [string, number])[1];
  return rows.filter((r, i) => i < k || r[1] === cut).map((r) => r[0]);
}

export function check(mod: CandidateModule): void {
  const topScorers = fn<TopScorers>(mod, 'topScorers');
  const board = new Map<string, number>([
    ['alice', 90],
    ['Bob', 90],
    ['carol', 75],
    ['dave', 75],
    ['erin', 75],
    ['frank', 60],
  ]);
  eq(topScorers(board, 1), ['Bob', 'alice'], 'tie at the top, code-unit name order');
  eq(topScorers(board, 3), ['Bob', 'alice', 'carol', 'dave', 'erin'], 'tie at the cut-off');
  eq(topScorers(board, 5), ['Bob', 'alice', 'carol', 'dave', 'erin'], 'exact boundary');
  eq(topScorers(board, 6).length, 6, 'k equals size');
  eq(topScorers(board, 50).length, 6, 'k above size');
  eq(topScorers(board, 0), [], 'k zero');
  eq(topScorers(board, -2), [], 'k negative');
  eq(topScorers(new Map(), 3), [], 'empty board');
  eq(board.size, 6, 'input untouched');
  const next = rng(707);
  for (let round = 0; round < 30; round += 1) {
    const m = new Map<string, number>();
    const n = randInt(next, 1, 20);
    for (let i = 0; i < n; i += 1) m.set(`p${randInt(next, 0, 99)}`, randInt(next, 0, 5));
    const k = randInt(next, -1, n + 1);
    eq(topScorers(m, k), oracle(m, k), `random board ${round}`);
  }
}
