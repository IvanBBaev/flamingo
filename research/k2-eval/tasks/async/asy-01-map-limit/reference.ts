export function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  return new Promise((resolve, reject) => {
    const results = new Array<R>(items.length);
    let next = 0;
    let done = 0;
    let failed = false;
    if (items.length === 0) {
      resolve([]);
      return;
    }
    const launch = (): void => {
      if (failed || next >= items.length) return;
      const index = next;
      next += 1;
      fn(items[index] as T, index).then(
        (value) => {
          if (failed) return;
          results[index] = value;
          done += 1;
          if (done === items.length) resolve(results);
          else launch();
        },
        (error: unknown) => {
          if (failed) return;
          failed = true;
          reject(error);
        },
      );
    };
    for (let i = 0; i < Math.min(limit, items.length); i += 1) launch();
  });
}
