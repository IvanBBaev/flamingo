export function clusters(
  hosts: readonly string[],
  links: readonly (readonly [string, string])[],
): string[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    let cur = x;
    while (cur !== root) {
      const up = parent.get(cur) as string;
      parent.set(cur, root);
      cur = up;
    }
    return root;
  };
  const add = (x: string): void => {
    if (!parent.has(x)) parent.set(x, x);
  };
  for (const host of hosts) add(host);
  for (const [a, b] of links) {
    add(a);
    add(b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const groups = new Map<string, string[]>();
  for (const host of parent.keys()) {
    const root = find(host);
    const group = groups.get(root);
    if (group === undefined) groups.set(root, [host]);
    else group.push(host);
  }
  const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()]
    .map((group) => group.sort(byCodeUnit))
    .sort((a, b) => byCodeUnit(a[0] as string, b[0] as string));
}
