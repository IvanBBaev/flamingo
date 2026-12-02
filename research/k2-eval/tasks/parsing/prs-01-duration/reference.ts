const UNIT_SECONDS = [86400, 3600, 60, 1];

export function parseDuration(text: string): number {
  const match = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (text === '' || match === null) throw new Error(`invalid duration: ${text}`);
  let total = 0;
  UNIT_SECONDS.forEach((seconds, index) => {
    const part = match[index + 1];
    if (part !== undefined) total += Number(part) * seconds;
  });
  return total;
}
