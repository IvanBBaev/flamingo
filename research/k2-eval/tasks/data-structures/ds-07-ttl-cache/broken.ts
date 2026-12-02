// Near miss: an entry counts as expired only after its expiry time (`>` instead of `>=`).
export class TtlCache<K, V> {
  readonly #defaultTtlMs: number;
  readonly #now: () => number;
  readonly #entries = new Map<K, { value: V; expiry: number }>();

  constructor(defaultTtlMs: number, now: () => number) {
    this.#defaultTtlMs = defaultTtlMs;
    this.#now = now;
  }

  #live(key: K): { value: V; expiry: number } | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (this.#now() > entry.expiry) {
      this.#entries.delete(key);
      return undefined;
    }
    return entry;
  }

  set(key: K, value: V, ttlMs?: number): void {
    const ttl = ttlMs ?? this.#defaultTtlMs;
    if (!Number.isFinite(ttl) || ttl < 0) throw new RangeError(`invalid ttl: ${ttl}`);
    this.#entries.set(key, { value, expiry: this.#now() + ttl });
  }

  get(key: K): V | undefined {
    return this.#live(key)?.value;
  }

  has(key: K): boolean {
    return this.#live(key) !== undefined;
  }

  delete(key: K): boolean {
    const live = this.#live(key) !== undefined;
    this.#entries.delete(key);
    return live;
  }

  get size(): number {
    let count = 0;
    for (const key of [...this.#entries.keys()]) if (this.#live(key) !== undefined) count += 1;
    return count;
  }
}
