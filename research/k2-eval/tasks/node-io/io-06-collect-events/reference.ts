import type { EventEmitter } from 'node:events';

export function collectEvents(
  emitter: EventEmitter,
  event: string,
  count: number,
): Promise<unknown[]> {
  if (!Number.isInteger(count) || count < 0) {
    return Promise.reject(new RangeError(`invalid count: ${count}`));
  }
  if (count === 0) return Promise.resolve([]);
  return new Promise<unknown[]>((resolve, reject) => {
    const values: unknown[] = [];
    const cleanup = (): void => {
      emitter.off(event, onEvent);
      emitter.off('error', onError);
    };
    const onEvent = (value: unknown): void => {
      values.push(value);
      if (values.length === count) {
        cleanup();
        resolve(values);
      }
    };
    const onError = (error: unknown): void => {
      cleanup();
      reject(error);
    };
    emitter.on(event, onEvent);
    emitter.on('error', onError);
  });
}
