// Near miss: the refill loop compares with <=, so one item more than the concurrency runs at once.
export async function* mapOrdered<T, R>(
  source: AsyncIterable<T>,
  concurrency: number,
  fn: (item: T) => Promise<R>,
): AsyncGenerator<R, void, undefined> {
  const iterator = source[Symbol.asyncIterator]();
  const inProgress: Promise<R>[] = [];
  let exhausted = false;
  for (;;) {
    while (!exhausted && inProgress.length <= concurrency) {
      const step = await iterator.next();
      if (step.done === true) exhausted = true;
      else inProgress.push(fn(step.value));
    }
    const head = inProgress.shift();
    if (head === undefined) return;
    yield await head;
  }
}
