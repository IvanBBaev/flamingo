// Near miss: the signal is checked only before each step, so an abort waits for the running step.
export async function runSteps<T>(
  steps: readonly ((signal: AbortSignal) => Promise<T>)[],
  signal: AbortSignal,
): Promise<T[]> {
  signal.throwIfAborted();
  const results: T[] = [];
  for (const step of steps) {
    signal.throwIfAborted();
    results.push(await step(signal));
  }
  return results;
}
