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
  const mem = new Map<number, number>();
  let inTable = false;
  for (const line of text.split('\n')) {
    if (/^\s*PID\s+MEM\s*$/.test(line)) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const match = /^\s*(\d+)\s+(\d+(?:\.\d+)?)([BKMGT]?)[+-]?\s*$/.exec(line);
    if (match === null) continue;
    const unit = UNITS[match[3] ?? ''] ?? 1;
    mem.set(Number(match[1]), Math.round(Number(match[2]) * unit));
  }
  return mem;
}
