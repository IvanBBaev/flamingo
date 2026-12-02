export type RetryOptions = {
  attempts: number;
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
};

export async function retry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= options.attempts) throw error;
      await options.sleep(options.baseDelayMs * 2 ** (attempt - 1));
    }
  }
}
