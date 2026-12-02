export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};

export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs: number,
  timer: Timer,
): (...args: A) => void {
  let inInterval = false;
  let remembered: A | undefined;
  const end = (): void => {
    const args = remembered;
    remembered = undefined;
    if (args === undefined) {
      inInterval = false;
      return;
    }
    timer.setTimeout(end, intervalMs);
    fn(...args);
  };
  return (...args: A): void => {
    if (inInterval) {
      remembered = args;
      return;
    }
    inInterval = true;
    timer.setTimeout(end, intervalMs);
    fn(...args);
  };
}
