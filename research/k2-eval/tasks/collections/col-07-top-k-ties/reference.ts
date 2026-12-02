export function topScorers(scores: ReadonlyMap<string, number>, k: number): string[] {
  if (k <= 0) return [];
  const rows = [...scores].sort((a, b) => {
    if (a[1] !== b[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  if (k >= rows.length) return rows.map(([name]) => name);
  const cut = (rows[k - 1] as [string, number])[1];
  let end = k;
  while (end < rows.length && (rows[end] as [string, number])[1] === cut) end += 1;
  return rows.slice(0, end).map(([name]) => name);
}
