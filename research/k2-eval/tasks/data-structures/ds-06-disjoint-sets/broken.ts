// Near miss: union attaches the larger root under the smaller one but still adds the size to
// the larger root, so the surviving root reports a stale size.
export class DisjointSets {
  readonly #parent: Int32Array;
  readonly #size: Int32Array;
  #groups: number;

  constructor(n: number) {
    this.#parent = new Int32Array(n);
    this.#size = new Int32Array(n).fill(1);
    for (let i = 0; i < n; i += 1) this.#parent[i] = i;
    this.#groups = n;
  }

  get groups(): number {
    return this.#groups;
  }

  find(a: number): number {
    if (!Number.isInteger(a) || a < 0 || a >= this.#parent.length) {
      throw new RangeError(`no such element: ${a}`);
    }
    let root = a;
    while (this.#parent[root] !== root) root = this.#parent[root] ?? root;
    let x = a;
    while (x !== root) {
      const up = this.#parent[x] ?? root;
      this.#parent[x] = root;
      x = up;
    }
    return root;
  }

  union(a: number, b: number): boolean {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;
    if ((this.#size[ra] ?? 0) < (this.#size[rb] ?? 0)) [ra, rb] = [rb, ra];
    this.#parent[ra] = rb;
    this.#size[ra] = (this.#size[ra] ?? 0) + (this.#size[rb] ?? 0);
    this.#groups -= 1;
    return true;
  }

  connected(a: number, b: number): boolean {
    return this.find(a) === this.find(b);
  }

  sizeOf(a: number): number {
    return this.#size[this.find(a)] ?? 0;
  }
}
