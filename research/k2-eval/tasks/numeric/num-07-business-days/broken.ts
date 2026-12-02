// Near miss: holidays are ignored when counting backwards.
const DAY_MS = 86_400_000;

function parse(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function format(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addBusinessDays(start: string, days: number, holidays: readonly string[]): string {
  const off = new Set(holidays);
  const isBusiness = (ms: number): boolean => {
    const weekday = new Date(ms).getUTCDay();
    return weekday !== 0 && weekday !== 6 && !off.has(format(ms));
  };
  let ms = parse(start);
  if (days === 0) {
    while (!isBusiness(ms)) ms += DAY_MS;
    return format(ms);
  }
  const step = days > 0 ? DAY_MS : -DAY_MS;
  let left = Math.abs(days);
  while (left > 0) {
    ms += step;
    const weekday = new Date(ms).getUTCDay();
    const counts = step > 0 ? isBusiness(ms) : weekday !== 0 && weekday !== 6;
    if (counts) left -= 1;
  }
  return format(ms);
}
