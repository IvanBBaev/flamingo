const UNITS: Record<string, number> = {
  '': 1,
  B: 1,
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
};

/**
 * Parses `top -l 1 -stats pid,mem -pid …` into bytes per PID. `top` prints the memory column
 * rounded to its unit (e.g. `602M`), sometimes with a trailing `+` / `-` trend marker; the
 * header block above the `PID MEM` line is ignored.
 */
export function parseTopMem(text: string): Map<number, number> {
  return new Map(parseTables(text, 'MEM').flatMap((table) => [...table]));
}

/** Parses `top -l 0 -stats pid,purg -pid …`: the purgeable bytes per PID of each sample. */
export function parseTopPurgeable(text: string): Map<number, number>[] {
  // `top` is stopped at any moment: an unfinished last line may have lost its unit.
  return parseTables(text.slice(0, text.lastIndexOf('\n') + 1), 'PURG');
}

/** The rows below every `PID <column>` line, in bytes. */
function parseTables(text: string, column: string): Map<number, number>[] {
  const tables: Map<number, number>[] = [];
  const header = new RegExp(`^\\s*PID\\s+${column}\\s*$`);
  for (const line of text.split('\n')) {
    if (header.test(line)) {
      tables.push(new Map());
      continue;
    }
    const match = /^\s*(\d+)\s+(\d+(?:\.\d+)?)([BKMGT]?)[+-]?\s*$/.exec(line);
    if (match === null) continue;
    const unit = UNITS[match[3] ?? ''] ?? 1;
    tables.at(-1)?.set(Number(match[1]), Math.round(Number(match[2]) * unit));
  }
  return tables;
}
