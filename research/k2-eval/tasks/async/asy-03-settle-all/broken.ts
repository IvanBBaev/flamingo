// Near miss: runs the tasks one after another instead of starting them all at once.
export type Settled<T> = { status: 'ok'; value: T } | { status: 'error'; error: unknown };

export async function settle<T>(tasks: readonly (() => T | Promise<T>)[]): Promise<Settled<T>[]> {
  const results: Settled<T>[] = [];
  for (const task of tasks) {
    try {
      results.push({ status: 'ok', value: await task() });
    } catch (error) {
      results.push({ status: 'error', error });
    }
  }
  return results;
}
