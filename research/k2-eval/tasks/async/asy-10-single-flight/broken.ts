// Near miss: the entry is removed only on fulfilment, so a rejected flight stays cached.
export function singleFlight<K, V>(fn: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const inflight = new Map<K, Promise<V>>();
  return (key: K): Promise<V> => {
    const existing = inflight.get(key);
    if (existing !== undefined) return existing;
    const flight = fn(key).then((value) => {
      inflight.delete(key);
      return value;
    });
    inflight.set(key, flight);
    return flight;
  };
}
