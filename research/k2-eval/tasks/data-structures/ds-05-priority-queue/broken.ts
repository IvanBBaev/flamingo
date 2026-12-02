// Near miss: a plain binary heap on priority alone, so equal priorities leave in heap order,
// not first-in first-out.
type Entry<T> = { readonly item: T; readonly priority: number; readonly seq: number };

export class PriorityQueue<T> {
  #heap: Entry<T>[] = [];
  #seq = 0;

  get size(): number {
    return this.#heap.length;
  }

  #less(a: Entry<T>, b: Entry<T>): boolean {
    return a.priority < b.priority;
  }

  push(item: T, priority: number): void {
    const heap = this.#heap;
    heap.push({ item, priority, seq: this.#seq });
    this.#seq += 1;
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const child = heap[i] as Entry<T>;
      const up = heap[parent] as Entry<T>;
      if (!this.#less(child, up)) break;
      heap[i] = up;
      heap[parent] = child;
      i = parent;
    }
  }

  peek(): T | undefined {
    return this.#heap[0]?.item;
  }

  pop(): T | undefined {
    const heap = this.#heap;
    const top = heap[0];
    if (top === undefined) return undefined;
    const last = heap.pop() as Entry<T>;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && this.#less(heap[l] as Entry<T>, heap[m] as Entry<T>)) m = l;
        if (r < heap.length && this.#less(heap[r] as Entry<T>, heap[m] as Entry<T>)) m = r;
        if (m === i) break;
        const tmp = heap[i] as Entry<T>;
        heap[i] = heap[m] as Entry<T>;
        heap[m] = tmp;
        i = m;
      }
    }
    return top.item;
  }
}
