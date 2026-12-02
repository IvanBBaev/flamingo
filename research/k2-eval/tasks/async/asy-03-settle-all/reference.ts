export type Settled<T> = { status: 'ok'; value: T } | { status: 'error'; error: unknown };

export function settle<T>(tasks: readonly (() => T | Promise<T>)[]): Promise<Settled<T>[]> {
  const pending = tasks.map((task): Promise<Settled<T>> => {
    let started: Promise<T>;
    try {
      started = Promise.resolve(task());
    } catch (error) {
      return Promise.resolve({ status: 'error', error });
    }
    return started.then(
      (value): Settled<T> => ({ status: 'ok', value }),
      (error: unknown): Settled<T> => ({ status: 'error', error }),
    );
  });
  return Promise.all(pending);
}
