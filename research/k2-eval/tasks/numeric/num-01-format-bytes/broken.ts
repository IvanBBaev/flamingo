// Near miss: never promotes to the next unit when rounding reaches 1024.
const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let unit = 0;
  while (unit < UNITS.length - 1 && bytes >= 1024 ** (unit + 1)) unit += 1;
  const rounded = Math.round((bytes / 1024 ** unit) * 10) / 10;
  return `${rounded} ${UNITS[unit] ?? 'B'}`;
}
