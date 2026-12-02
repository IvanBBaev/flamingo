// Near miss: `<=` hands a tie to the highest-numbered worker instead of the lowest.
export function assignJobs(durations: readonly number[], workers: number): number[] {
  const load = new Array<number>(workers).fill(0);
  return durations.map((duration) => {
    let best = 0;
    for (let w = 1; w < workers; w += 1) {
      if ((load[w] as number) <= (load[best] as number)) best = w;
    }
    load[best] = (load[best] as number) + duration;
    return best;
  });
}
