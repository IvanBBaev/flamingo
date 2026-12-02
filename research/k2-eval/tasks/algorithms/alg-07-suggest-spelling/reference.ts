function editDistance(a: string, b: string): number {
  let prev: number[] = [];
  for (let j = 0; j <= b.length; j += 1) prev.push(j);
  for (let i = 1; i <= a.length; i += 1) {
    const row: number[] = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitute = (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(substitute, (prev[j] as number) + 1, (row[j - 1] as number) + 1));
    }
    prev = row;
  }
  return prev[b.length] as number;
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
