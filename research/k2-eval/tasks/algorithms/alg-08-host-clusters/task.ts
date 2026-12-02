import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-08-host-clusters',
  title: 'Group hosts into connected clusters',
  category: 'algorithms',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['clusters'],
  signature: `export function clusters(
  hosts: readonly string[],
  links: readonly (readonly [string, string])[],
): string[][];`,
  prompt: `Implement \`clusters(hosts, links)\` for a network inventory report.

- Each link \`[a, b]\` connects two hosts in both directions. Two hosts are in the same
  cluster when a chain of links connects them (directly or through other hosts).
- The set of hosts is every name in \`hosts\` plus every name that appears in a link. A host
  with no links forms a cluster of its own. Names may repeat; each host appears once in the
  result. A link from a host to itself is allowed.
- Sort the names inside each cluster in code-unit order (\`a < b\`), and sort the clusters by
  their first (smallest) name in the same order.
- Do not modify the inputs.`,
};

type Clusters = (
  hosts: readonly string[],
  links: readonly (readonly [string, string])[],
) => string[][];

function oracle(
  hosts: readonly string[],
  links: readonly (readonly [string, string])[],
): string[][] {
  const all = new Set<string>(hosts);
  for (const [a, b] of links) all.add(a).add(b);
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of [...all].sort()) {
    if (seen.has(start)) continue;
    const group: string[] = [];
    const stack = [start];
    seen.add(start);
    for (let h = stack.pop(); h !== undefined; h = stack.pop()) {
      group.push(h);
      for (const [a, b] of links) {
        const other = a === h ? b : b === h ? a : undefined;
        if (other !== undefined && !seen.has(other)) {
          seen.add(other);
          stack.push(other);
        }
      }
    }
    out.push(group.sort());
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const clusters = fn<Clusters>(mod, 'clusters');
  eq(
    clusters(
      ['web1', 'db1', 'cache', 'web1', 'Lonely'],
      [
        ['web1', 'web2'],
        ['db1', 'db2'],
        ['web2', 'db2'],
        ['cache', 'cache'],
        ['mq', 'mq2'],
      ],
    ),
    [['Lonely'], ['cache'], ['db1', 'db2', 'web1', 'web2'], ['mq', 'mq2']],
    'transitive clusters, link-only hosts, self link',
  );
  eq(clusters([], []), [], 'empty');
  eq(
    clusters(
      ['a'],
      [
        ['a', 'b'],
        ['c', 'd'],
        ['e', 'f'],
        ['d', 'e'],
        ['b', 'c'],
      ],
    ),
    [['a', 'b', 'c', 'd', 'e', 'f']],
    'chain merged out of order',
  );
  const next = rng(8080);
  for (let round = 0; round < 40; round += 1) {
    const n = randInt(next, 1, 15);
    const hosts = Array.from({ length: randInt(next, 0, n) }, () => `h${randInt(next, 0, n)}`);
    const links: [string, string][] = Array.from({ length: randInt(next, 0, n) }, () => [
      `h${randInt(next, 0, n)}`,
      `h${randInt(next, 0, n)}`,
    ]);
    eq(clusters(hosts, links), oracle(hosts, links), `random network ${round}`);
  }
}
