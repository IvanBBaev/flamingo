// Near miss: trailing padding is left on each line.
const NUMBER = /^-?\d+(\.\d+)?$/;

export function formatTable(rows: string[][]): string {
  const header = rows[0];
  if (header === undefined) return '';
  const widths = header.map((_, col) => Math.max(...rows.map((row) => (row[col] ?? '').length)));
  const line = (cells: string[]): string => cells.join('  ');
  const out = [
    line(header.map((cell, col) => cell.padEnd(widths[col] ?? 0))),
    line(widths.map((w) => '-'.repeat(w))),
  ];
  for (const row of rows.slice(1)) {
    out.push(
      line(
        row.map((cell, col) =>
          NUMBER.test(cell) ? cell.padStart(widths[col] ?? 0) : cell.padEnd(widths[col] ?? 0),
        ),
      ),
    );
  }
  return out.join('\n');
}
