const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let unit = 0;
  while (unit < UNITS.length - 1 && bytes >= 1024 ** (unit + 1)) unit += 1;
  let rounded = Math.round((bytes / 1024 ** unit) * 10) / 10;
  if (rounded === 1024 && unit < UNITS.length - 1) {
    unit += 1;
    rounded = 1;
  }
  return `${rounded} ${UNITS[unit] ?? 'B'}`;
}
