// Near miss: `<=` lets a later run win a tie, so equal keys come out in reverse run order.
export function mergeRuns<T>(runs: readonly (readonly T[])[], keyOf: (item: T) => number): T[] {
  const pos = runs.map(() => 0);
  const out: T[] = [];
  for (;;) {
    let best = -1;
    let bestKey = 0;
    for (let r = 0; r < runs.length; r += 1) {
      const run = runs[r] as readonly T[];
      const p = pos[r] as number;
      if (p >= run.length) continue;
      const k = keyOf(run[p] as T);
      if (best === -1 || k <= bestKey) {
        best = r;
        bestKey = k;
      }
    }
    if (best === -1) return out;
    const run = runs[best] as readonly T[];
    out.push(run[pos[best] as number] as T);
    pos[best] = (pos[best] as number) + 1;
  }
}
