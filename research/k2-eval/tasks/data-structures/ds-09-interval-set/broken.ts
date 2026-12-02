// Near miss: add merges overlapping intervals but not merely touching ones, so [1, 3] and
// [3, 5] stay separate.
export class IntervalSet {
  #items: Array<[number, number]> = [];

  add(start: number, end: number): void {
    if (start >= end) return;
    let lo = start;
    let hi = end;
    const kept: Array<[number, number]> = [];
    for (const [s, e] of this.#items) {
      if (e <= lo || s >= hi) {
        kept.push([s, e]);
      } else {
        lo = Math.min(lo, s);
        hi = Math.max(hi, e);
      }
    }
    kept.push([lo, hi]);
    kept.sort((x, y) => x[0] - y[0]);
    this.#items = kept;
  }

  remove(start: number, end: number): void {
    if (start >= end) return;
    const kept: Array<[number, number]> = [];
    for (const [s, e] of this.#items) {
      if (e <= start || s >= end) {
        kept.push([s, e]);
        continue;
      }
      if (s < start) kept.push([s, start]);
      if (e > end) kept.push([end, e]);
    }
    this.#items = kept;
  }

  has(x: number): boolean {
    return this.#items.some(([s, e]) => s <= x && x < e);
  }

  toArray(): Array<[number, number]> {
    return this.#items.map(([s, e]): [number, number] => [s, e]);
  }

  total(): number {
    return this.#items.reduce((sum, [s, e]) => sum + (e - s), 0);
  }
}
