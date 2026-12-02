// Near miss: rank counts elements less than or equal to x instead of strictly less.
export class SortedMultiset {
  readonly #items: number[] = [];

  /** First index whose element is >= x (strict: > x). */
  #bound(x: number, strict: boolean): number {
    let lo = 0;
    let hi = this.#items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const v = this.#items[mid] ?? 0;
      if (v < x || (strict && v === x)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  get size(): number {
    return this.#items.length;
  }

  add(x: number): void {
    this.#items.splice(this.#bound(x, true), 0, x);
  }

  remove(x: number): boolean {
    const i = this.#bound(x, false);
    if (this.#items[i] !== x) return false;
    this.#items.splice(i, 1);
    return true;
  }

  count(x: number): number {
    return this.#bound(x, true) - this.#bound(x, false);
  }

  rank(x: number): number {
    return this.#bound(x, true);
  }

  at(k: number): number | undefined {
    if (!Number.isInteger(k) || k < 0 || k >= this.#items.length) return undefined;
    return this.#items[k];
  }

  countRange(lo: number, hi: number): number {
    if (lo >= hi) return 0;
    return this.#bound(hi, false) - this.#bound(lo, false);
  }

  next(x: number): number | undefined {
    return this.#items[this.#bound(x, true)];
  }

  prev(x: number): number | undefined {
    const i = this.#bound(x, false);
    return i === 0 ? undefined : this.#items[i - 1];
  }

  toArray(): number[] {
    return [...this.#items];
  }
}
