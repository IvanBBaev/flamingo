// Near miss: release frees the permit and the woken waiter takes it later, so it can be stolen.
export class Semaphore {
  #available: number;
  readonly #waiters: (() => void)[] = [];

  constructor(permits: number) {
    this.#available = permits;
  }

  get available(): number {
    return this.#available;
  }

  async acquire(): Promise<void> {
    if (this.tryAcquire()) return;
    await new Promise<void>((resolve) => {
      this.#waiters.push(resolve);
    });
    this.#available -= 1;
  }

  tryAcquire(): boolean {
    if (this.#available > 0 && this.#waiters.length === 0) {
      this.#available -= 1;
      return true;
    }
    return false;
  }

  release(): void {
    this.#available += 1;
    this.#waiters.shift()?.();
  }
}
