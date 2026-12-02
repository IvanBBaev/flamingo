export function singleFlight<K, V>(fn: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const inflight = new Map<K, Promise<V>>();
  return (key: K): Promise<V> => {
    const existing = inflight.get(key);
    if (existing !== undefined) return existing;
    const flight = fn(key).finally(() => {
      inflight.delete(key);
    });
    inflight.set(key, flight);
    return flight;
  };
}
