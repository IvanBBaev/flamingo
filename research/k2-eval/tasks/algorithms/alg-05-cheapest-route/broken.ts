// Near miss: every link is also added in reverse, as if the network were two-way.
export type Link = { readonly from: string; readonly to: string; readonly cost: number };

export function cheapestCost(links: readonly Link[], start: string, goal: string): number | null {
  const out = new Map<string, Link[]>();
  const add = (link: Link): void => {
    const list = out.get(link.from);
    if (list === undefined) out.set(link.from, [link]);
    else list.push(link);
  };
  for (const link of links) {
    add(link);
    add({ from: link.to, to: link.from, cost: link.cost });
  }
  const dist = new Map<string, number>([[start, 0]]);
  const done = new Set<string>();
  for (;;) {
    let current: string | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const [place, d] of dist) {
      if (!done.has(place) && d < best) {
        best = d;
        current = place;
      }
    }
    if (current === undefined) return null;
    if (current === goal) return best;
    done.add(current);
    for (const link of out.get(current) ?? []) {
      const known = dist.get(link.to);
      if (known === undefined || best + link.cost < known) dist.set(link.to, best + link.cost);
    }
  }
}
