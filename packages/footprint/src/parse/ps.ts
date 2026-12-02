/** Parses `ps -A -o pid=,ppid=` into `[pid, ppid]` pairs; malformed lines are skipped. */
export function parsePsPairs(text: string): Array<readonly [number, number]> {
  const pairs: Array<readonly [number, number]> = [];
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (match !== null) pairs.push([Number(match[1]), Number(match[2])]);
  }
  return pairs;
}

/** `root` followed by all its descendants, breadth first. `root` is kept even if absent. */
export function processTree(root: number, pairs: ReadonlyArray<readonly [number, number]>) {
  const children = new Map<number, number[]>();
  for (const [pid, ppid] of pairs) {
    if (pid === ppid) continue;
    const list = children.get(ppid) ?? [];
    list.push(pid);
    children.set(ppid, list);
  }
  const tree = [root];
  const seen = new Set(tree);
  for (let i = 0; i < tree.length; i++) {
    for (const child of children.get(tree[i] as number) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      tree.push(child);
    }
  }
  return tree;
}

/** Parses `ps -o pid=,rss= -p …` into bytes per PID (`rss` is in KiB). */
export function parsePsRss(text: string): Map<number, number> {
  const rss = new Map<number, number>();
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (match !== null) rss.set(Number(match[1]), Number(match[2]) * 1024);
  }
  return rss;
}
