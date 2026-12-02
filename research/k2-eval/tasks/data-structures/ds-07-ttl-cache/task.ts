import { assert, ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-07-ttl-cache',
  title: 'Cache with per-entry expiry and an injected clock',
  category: 'data-structures',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['TtlCache'],
  signature: `export class TtlCache<K, V> {
  constructor(defaultTtlMs: number, now: () => number);
  set(key: K, value: V, ttlMs?: number): void;
  get(key: K): V | undefined;
  has(key: K): boolean;
  delete(key: K): boolean;
  get size(): number;
}`,
  prompt: `Implement the class \`TtlCache<K, V>\`, a key-value store whose entries expire. Keys are
compared like \`Map\` keys. Time comes only from the injected clock \`now()\` (milliseconds);
never read the real clock.

- \`set(key, value, ttlMs?)\` stores the value with the expiry time \`now() + ttl\`, where
  \`ttl\` is \`ttlMs\` if given and \`defaultTtlMs\` otherwise. Setting an existing key replaces
  both its value and its expiry.
- An entry is expired once \`now() >= expiry\`. So a ttl of \`0\` stores an entry that is
  already expired, and an entry set at time 100 with ttl 50 is live at 149 and expired at 150.
- \`get(key)\` returns the value of a live entry, otherwise \`undefined\`.
- \`has(key)\` tells whether a live entry exists for the key.
- \`delete(key)\` removes the entry and returns \`true\` only if a live entry was removed.
- \`size\` is the number of live entries at the current time.
- \`set\` throws a \`RangeError\` if the ttl it would use is negative or not a finite number.`,
};

type Cache = {
  set(key: string, value: number, ttlMs?: number): void;
  get(key: string): number | undefined;
  has(key: string): boolean;
  delete(key: string): boolean;
  readonly size: number;
};
type CacheCtor = new (defaultTtlMs: number, now: () => number) => Cache;

export function check(mod: CandidateModule): void {
  const TtlCache = ctor<CacheCtor>(mod, 'TtlCache');
  let time = 100;
  const c = new TtlCache(50, () => time);
  c.set('a', 1);
  c.set('b', 2, 10);
  c.set('z', 9, 0);
  eq(
    [c.get('a'), c.get('b'), c.get('z'), c.has('z'), c.size],
    [1, 2, undefined, false, 2],
    't=100',
  );
  time = 109;
  eq([c.has('b'), c.size], [true, 2], 't=109');
  time = 110;
  eq([c.has('b'), c.get('b'), c.size], [false, undefined, 1], 't=110 boundary');
  c.set('a', 10, 100);
  time = 160;
  eq([c.get('a'), c.size], [10, 1], 'replace resets expiry');
  eq([c.delete('a'), c.delete('a'), c.delete('b')], [true, false, false], 'delete');
  c.set('q', 5);
  time = 210;
  eq([c.delete('q'), c.size], [false, 0], 'delete of an expired entry');
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    try {
      c.set('x', 1, bad);
      assert.fail(`ttl ${bad} must throw`);
    } catch (error) {
      assert.ok(error instanceof RangeError, `ttl ${bad} throws a RangeError`);
    }
  }

  const next = rng(31337);
  let clock = 0;
  const cache = new TtlCache(20, () => clock);
  const model = new Map<string, { value: number; expiry: number }>();
  const live = (k: string): boolean => (model.get(k)?.expiry ?? -1) > clock;
  for (let step = 0; step < 4000; step += 1) {
    clock += randInt(next, 0, 3);
    const key = `k${randInt(next, 0, 15)}`;
    const op = randInt(next, 0, 9);
    if (op < 4) {
      const value = randInt(next, 0, 999);
      const ttl = randInt(next, 0, 3) === 0 ? undefined : randInt(next, 0, 30);
      cache.set(key, value, ttl);
      model.set(key, { value, expiry: clock + (ttl ?? 20) });
    } else if (op < 7) {
      eq(cache.get(key), live(key) ? model.get(key)?.value : undefined, `get at step ${step}`);
    } else if (op < 8) {
      const expected = live(key);
      model.delete(key);
      eq(cache.delete(key), expected, `delete at step ${step}`);
    } else {
      const expected = [...model.keys()].filter(live).length;
      eq(cache.size, expected, `size at step ${step}`);
    }
  }
}
