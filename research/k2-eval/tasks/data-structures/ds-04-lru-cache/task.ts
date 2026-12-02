import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-04-lru-cache',
  title: 'Least-recently-used cache',
  category: 'data-structures',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['LruCache'],
  signature: `export class LruCache<K, V> {
  constructor(capacity: number);
  get size(): number;
  get(key: K): V | undefined;
  set(key: K, value: V): void;
  has(key: K): boolean;
  delete(key: K): boolean;
  keys(): K[];
}`,
  prompt: `Implement the class \`LruCache<K, V>\`, a key-value cache that holds at most \`capacity\`
entries (\`capacity\` is an integer >= 1). Keys are compared like \`Map\` keys.

- \`get(key)\` returns the value, or \`undefined\` if the key is absent. A hit makes the entry
  the most recently used.
- \`set(key, value)\` inserts or replaces the value and makes the entry the most recently used.
  If an insert takes the cache above \`capacity\`, the least recently used entry is removed.
- \`has(key)\` tells whether the key is present; it does **not** change the usage order.
- \`delete(key)\` removes the entry and returns whether it was present.
- \`size\` is the number of entries; \`keys()\` returns the keys from least to most recently
  used.`,
};

type Cache = {
  readonly size: number;
  get(key: string): number | undefined;
  set(key: string, value: number): void;
  has(key: string): boolean;
  delete(key: string): boolean;
  keys(): string[];
};

/** Oracle: a Map keeps insertion order, so re-inserting moves a key to the end. */
class Model {
  readonly map = new Map<string, number>();
  readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }
  get(key: string): number | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }
  set(key: string, value: number): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
  }
}

export function check(mod: CandidateModule): void {
  const LruCache = ctor<new (capacity: number) => Cache>(mod, 'LruCache');
  const cache = new LruCache(3);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  eq(cache.get('a'), 1, 'hit');
  cache.set('d', 4);
  eq(cache.keys(), ['c', 'a', 'd'], 'b was least recently used and is evicted');
  eq(cache.has('c'), true, 'has');
  cache.set('e', 5);
  eq(cache.keys(), ['a', 'd', 'e'], 'has() does not refresh c');
  cache.set('a', 10);
  eq([cache.keys(), cache.get('a'), cache.size], [['d', 'e', 'a'], 10, 3], 'update refreshes');
  eq([cache.delete('d'), cache.delete('zz'), cache.keys()], [true, false, ['e', 'a']], 'delete');
  eq(cache.get('missing'), undefined, 'miss');

  const next = rng(4242);
  const subject = new LruCache(5);
  const model = new Model(5);
  for (let step = 0; step < 3000; step += 1) {
    const key = `k${randInt(next, 0, 9)}`;
    if (randInt(next, 0, 2) === 0) {
      subject.set(key, step);
      model.set(key, step);
    } else {
      eq(subject.get(key), model.get(key), `get ${key} at step ${step}`);
    }
    if (step % 50 === 0) eq(subject.keys(), [...model.map.keys()], `order at step ${step}`);
  }
  eq(subject.size, model.map.size, 'final size');
}
