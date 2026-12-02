// Near miss: on success only the event listener is removed; the 'error' listener stays behind.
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
    const onEvent = (value: unknown): void => {
      values.push(value);
      if (values.length === count) {
        emitter.off(event, onEvent);
        resolve(values);
      }
    };
    const onError = (error: unknown): void => {
      emitter.off(event, onEvent);
      emitter.off('error', onError);
      reject(error);
    };
    emitter.on(event, onEvent);
    emitter.on('error', onError);
  });
}
