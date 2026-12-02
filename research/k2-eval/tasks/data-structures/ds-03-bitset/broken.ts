// Near miss: the range check uses `index > size`, so index == size is accepted.
export class BitSet {
  readonly size: number;
  #words: Uint32Array;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 0) throw new RangeError('size must be an integer >= 0');
    this.size = size;
    this.#words = new Uint32Array(Math.ceil(size / 32));
  }

  #check(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index > this.size) {
      throw new RangeError(`index out of range: ${index}`);
    }
  }

  set(index: number): void {
    this.#check(index);
    this.#words[index >>> 5] = (this.#words[index >>> 5] ?? 0) | (1 << (index & 31));
  }

  clear(index: number): void {
    this.#check(index);
    this.#words[index >>> 5] = (this.#words[index >>> 5] ?? 0) & ~(1 << (index & 31));
  }

  toggle(index: number): void {
    this.#check(index);
    this.#words[index >>> 5] = (this.#words[index >>> 5] ?? 0) ^ (1 << (index & 31));
  }

  has(index: number): boolean {
    this.#check(index);
    return ((this.#words[index >>> 5] ?? 0) & (1 << (index & 31))) !== 0;
  }

  count(): number {
    let total = 0;
    for (const word of this.#words) {
      let w = word;
      while (w !== 0) {
        w &= w - 1;
        total += 1;
      }
    }
    return total;
  }

  toArray(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.size; i += 1) {
      if (((this.#words[i >>> 5] ?? 0) & (1 << (i & 31))) !== 0) out.push(i);
    }
    return out;
  }
}
