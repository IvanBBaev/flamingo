// Near miss: toArray walks the slots from index 0 instead of from the head, so the order is
// wrong once the buffer has wrapped.
export class RingBuffer<T> {
  readonly capacity: number;
  #items: (T | undefined)[];
  #head = 0;
  #count = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('capacity must be an integer >= 1');
    }
    this.capacity = capacity;
    this.#items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.#count;
  }

  push(item: T): T | undefined {
    if (this.#count === this.capacity) {
      const evicted = this.#items[this.#head];
      this.#items[this.#head] = item;
      this.#head = (this.#head + 1) % this.capacity;
      return evicted;
    }
    this.#items[(this.#head + this.#count) % this.capacity] = item;
    this.#count += 1;
    return undefined;
  }

  shift(): T | undefined {
    if (this.#count === 0) return undefined;
    const item = this.#items[this.#head];
    this.#items[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.capacity;
    this.#count -= 1;
    return item;
  }

  toArray(): T[] {
    return this.#items.filter((item): item is T => item !== undefined);
  }
}
