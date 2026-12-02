// Shared helpers for the hidden checks of the async tasks: a fake timer and a promise tracker.
// Lives beside the task directories; it is not a task.

/** The timer interface the async task prompts hand to the candidate. */
export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};

type Entry = { readonly at: number; readonly callback: () => void };

/** A manual clock: time only moves through `advance`. */
export class FakeTimer implements Timer {
  now = 0;
  #seq = 0;
  readonly #pending = new Map<number, Entry>();

  setTimeout = (callback: () => void, ms: number): number => {
    this.#seq += 1;
    this.#pending.set(this.#seq, { at: this.now + Math.max(0, ms), callback });
    return this.#seq;
  };

  clearTimeout = (id: number): void => {
    this.#pending.delete(id);
  };

  /** Timers scheduled and not yet fired or cleared. */
  get active(): number {
    return this.#pending.size;
  }

  /** Moves time forward by `ms`, firing due timers in time order (then creation order). */
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let nextId: number | undefined;
      let next: Entry | undefined;
      for (const [id, entry] of this.#pending) {
        if (entry.at <= target && (next === undefined || entry.at < next.at)) {
          nextId = id;
          next = entry;
        }
      }
      if (nextId === undefined || next === undefined) break;
      this.#pending.delete(nextId);
      this.now = next.at;
      next.callback();
    }
    this.now = target;
  }
}

export type Tracked<T> = {
  state: 'pending' | 'fulfilled' | 'rejected';
  value: T | undefined;
  error: unknown;
};

/** Observes a promise without awaiting it; also marks its rejection as handled. */
export function track<T>(promise: Promise<T>): Tracked<T> {
  const tracked: Tracked<T> = { state: 'pending', value: undefined, error: undefined };
  promise.then(
    (value) => {
      tracked.state = 'fulfilled';
      tracked.value = value;
    },
    (error: unknown) => {
      tracked.state = 'rejected';
      tracked.error = error;
    },
  );
  return tracked;
}
