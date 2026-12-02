export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};

export class TimeoutError extends Error {
  override name = 'TimeoutError';

  constructor(ms: number) {
    super(`timed out after ${ms} ms`);
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, timer: Timer): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = timer.setTimeout(() => reject(new TimeoutError(ms)), ms);
    promise.then(
      (value) => {
        timer.clearTimeout(id);
        resolve(value);
      },
      (error: unknown) => {
        timer.clearTimeout(id);
        reject(error);
      },
    );
  });
}
