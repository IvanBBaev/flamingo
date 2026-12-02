// Near miss: a link relabels only its second host, not the rest of that host's cluster.
export function clusters(
  hosts: readonly string[],
  links: readonly (readonly [string, string])[],
): string[][] {
  const label = new Map<string, string>();
  const add = (x: string): void => {
    if (!label.has(x)) label.set(x, x);
  };
  for (const host of hosts) add(host);
  for (const [a, b] of links) {
    add(a);
    add(b);
    label.set(b, label.get(a) as string);
  }
  const groups = new Map<string, string[]>();
  for (const [host, root] of label) {
    const group = groups.get(root);
    if (group === undefined) groups.set(root, [host]);
    else group.push(host);
  }
  const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()]
    .map((group) => group.sort(byCodeUnit))
    .sort((a, b) => byCodeUnit(a[0] as string, b[0] as string));
}
