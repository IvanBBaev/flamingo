// Near miss: waiters are woken last in, first out.
export class Mutex {
  #held = false;
  readonly #waiters: ((release: () => void) => void)[] = [];

  get locked(): boolean {
    return this.#held;
  }

  lock(): Promise<() => void> {
    return new Promise((resolve) => {
      if (!this.#held && this.#waiters.length === 0) {
        this.#held = true;
        resolve(this.#makeRelease());
      } else {
        this.#waiters.push(resolve);
      }
    });
  }

  async runExclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    const release = await this.lock();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  #makeRelease(): () => void {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = this.#waiters.pop();
      if (next === undefined) this.#held = false;
      else next(this.#makeRelease());
    };
  }
}
