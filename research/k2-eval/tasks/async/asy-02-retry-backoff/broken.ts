// Near miss: sleeps after every failure, including the last one.
export type RetryOptions = {
  attempts: number;
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
};

export async function retry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      await options.sleep(options.baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}
