// Near miss: growing copies the slots from index 0 instead of from the head, so items are
// scrambled whenever the buffer grows while the head is not at slot 0.
export class Deque<T> {
  #items: (T | undefined)[] = new Array<T | undefined>(8);
  #head = 0;
  #count = 0;

  get size(): number {
    return this.#count;
  }

  #grow(): void {
    if (this.#count < this.#items.length) return;
    const next = new Array<T | undefined>(this.#items.length * 2);
    for (let i = 0; i < this.#count; i += 1) {
      next[i] = this.#items[i];
    }
    this.#items = next;
    this.#head = 0;
  }

  pushFront(item: T): void {
    this.#grow();
    this.#head = (this.#head - 1 + this.#items.length) % this.#items.length;
    this.#items[this.#head] = item;
    this.#count += 1;
  }

  pushBack(item: T): void {
    this.#grow();
    this.#items[(this.#head + this.#count) % this.#items.length] = item;
    this.#count += 1;
  }

  popFront(): T | undefined {
    if (this.#count === 0) return undefined;
    const item = this.#items[this.#head];
    this.#items[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.#items.length;
    this.#count -= 1;
    return item;
  }

  popBack(): T | undefined {
    if (this.#count === 0) return undefined;
    const index = (this.#head + this.#count - 1) % this.#items.length;
    const item = this.#items[index];
    this.#items[index] = undefined;
    this.#count -= 1;
    return item;
  }

  peekFront(): T | undefined {
    return this.#count === 0 ? undefined : this.#items[this.#head];
  }

  peekBack(): T | undefined {
    if (this.#count === 0) return undefined;
    return this.#items[(this.#head + this.#count - 1) % this.#items.length];
  }

  toArray(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.#count; i += 1) {
      out.push(this.#items[(this.#head + i) % this.#items.length] as T);
    }
    return out;
  }
}
