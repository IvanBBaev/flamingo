// Near miss: validation lives inside the generator body, so the RangeError only appears lazily.
export function* windowed<T>(
  source: Iterable<T>,
  size: number,
  step: number,
): IterableIterator<T[]> {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`invalid size: ${size}`);
  if (!Number.isInteger(step) || step < 1) throw new RangeError(`invalid step: ${step}`);
  let buffer: T[] = [];
  let skip = 0;
  for (const item of source) {
    if (skip > 0) {
      skip -= 1;
      continue;
    }
    buffer.push(item);
    if (buffer.length === size) {
      yield buffer.slice();
      if (step >= size) {
        buffer = [];
        skip = step - size;
      } else {
        buffer = buffer.slice(step);
      }
    }
  }
}
