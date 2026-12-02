// Near miss: swapping two adjacent characters is counted as one edit (optimal string alignment).
function editDistance(a: string, b: string): number {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i += 1) {
    const row: number[] = [];
    for (let j = 0; j <= b.length; j += 1) {
      if (i === 0 || j === 0) {
        row.push(i + j);
        continue;
      }
      const up = (d[i - 1] as number[])[j] as number;
      const diag = (d[i - 1] as number[])[j - 1] as number;
      let best = Math.min(
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
        up + 1,
        (row[j - 1] as number) + 1,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, ((d[i - 2] as number[])[j - 2] as number) + 1);
      }
      row.push(best);
    }
    d.push(row);
  }
  return (d[a.length] as number[])[b.length] as number;
}

export function suggest(
  word: string,
  dictionary: readonly string[],
  maxDistance: number,
): string[] {
  return [...new Set(dictionary)]
    .map((candidate) => ({ candidate, d: editDistance(word, candidate) }))
    .filter((x) => x.d <= maxDistance)
    .sort((x, y) => {
      if (x.d !== y.d) return x.d - y.d;
      return x.candidate < y.candidate ? -1 : x.candidate > y.candidate ? 1 : 0;
    })
    .map((x) => x.candidate);
}
