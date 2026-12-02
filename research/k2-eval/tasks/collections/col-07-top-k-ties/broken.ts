// Near miss: returns exactly k names, splitting players tied with the k-th score.
export function topScorers(scores: ReadonlyMap<string, number>, k: number): string[] {
  if (k <= 0) return [];
  const rows = [...scores].sort((a, b) => {
    if (a[1] !== b[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  return rows.slice(0, k).map(([name]) => name);
}
