import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-05-cheapest-route',
  title: 'Cheapest route through one-way links',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['cheapestCost'],
  signature: `export type Link = { readonly from: string; readonly to: string; readonly cost: number };
export function cheapestCost(links: readonly Link[], start: string, goal: string): number | null;`,
  prompt: `Implement \`cheapestCost(links, start, goal)\` for a shipping planner. Each link is a
one-way connection from \`from\` to \`to\` with a non-negative \`cost\`.

- Links are directed: a link from A to B does not allow travel from B to A.
- Several links may connect the same pair of places, and a link may start and end at the
  same place.
- Return the smallest total cost of any route from \`start\` to \`goal\`, or \`null\` if
  \`goal\` cannot be reached. If \`start === goal\`, return 0 (even if \`start\` appears in no
  link).`,
};

type Link = { readonly from: string; readonly to: string; readonly cost: number };
type CheapestCost = (links: readonly Link[], start: string, goal: string) => number | null;

function oracle(links: readonly Link[], start: string, goal: string): number | null {
  const dist = new Map<string, number>([[start, 0]]);
  for (let round = 0; round <= links.length; round += 1) {
    for (const l of links) {
      const d = dist.get(l.from);
      if (d === undefined) continue;
      const cur = dist.get(l.to);
      if (cur === undefined || d + l.cost < cur) dist.set(l.to, d + l.cost);
    }
  }
  return dist.get(goal) ?? null;
}

export function check(mod: CandidateModule): void {
  const cheapestCost = fn<CheapestCost>(mod, 'cheapestCost');
  const net: Link[] = [
    { from: 'port', to: 'hub', cost: 4 },
    { from: 'port', to: 'depot', cost: 1 },
    { from: 'depot', to: 'hub', cost: 2 },
    { from: 'hub', to: 'store', cost: 5 },
    { from: 'depot', to: 'store', cost: 9 },
    { from: 'store', to: 'port', cost: 1 },
    { from: 'hub', to: 'store', cost: 3 },
    { from: 'hub', to: 'hub', cost: 0 },
  ];
  eq(cheapestCost(net, 'port', 'store'), 6, 'detour and parallel links');
  eq(cheapestCost(net, 'store', 'hub'), 4, 'route through the start of the network');
  eq(cheapestCost(net, 'hub', 'depot'), 5, 'long way round');
  eq(cheapestCost([{ from: 'a', to: 'b', cost: 2 }], 'b', 'a'), null, 'links are one-way');
  eq(cheapestCost(net, 'port', 'mars'), null, 'unknown goal');
  eq(cheapestCost([], 'x', 'x'), 0, 'start equals goal');
  const next = rng(5555);
  for (let round = 0; round < 40; round += 1) {
    const n = randInt(next, 2, 9);
    const links: Link[] = [];
    const m = randInt(next, 0, 20);
    for (let i = 0; i < m; i += 1) {
      links.push({
        from: `n${randInt(next, 0, n - 1)}`,
        to: `n${randInt(next, 0, n - 1)}`,
        cost: randInt(next, 0, 9),
      });
    }
    const s = `n${randInt(next, 0, n - 1)}`;
    const g = `n${randInt(next, 0, n - 1)}`;
    eq(cheapestCost(links, s, g), oracle(links, s, g), `random network ${round}`);
  }
}
