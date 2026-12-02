// Near miss: later calls update the arguments but do not restart the countdown.
export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};

export type Debounced<A extends unknown[]> = {
  call(...args: A): void;
  cancel(): void;
  flush(): void;
};

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
  timer: Timer,
): Debounced<A> {
  let id: number | undefined;
  let pending: A | undefined;
  const fire = (): void => {
    const args = pending;
    id = undefined;
    pending = undefined;
    if (args !== undefined) fn(...args);
  };
  return {
    call(...args: A): void {
      pending = args;
      if (id === undefined) id = timer.setTimeout(fire, waitMs);
    },
    cancel(): void {
      if (id !== undefined) timer.clearTimeout(id);
      id = undefined;
      pending = undefined;
    },
    flush(): void {
      if (id === undefined) return;
      timer.clearTimeout(id);
      fire();
    },
  };
}
