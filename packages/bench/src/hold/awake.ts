// Keeps the Mac awake while a cap is held, like `preventSleep` of the runner.
import { startCaffeinate } from '../runner/awake.ts';

/**
 * Starts `caffeinate` for this process and returns the function that stops it. It gets its own
 * process group: a Ctrl-C in the terminal goes to the held command, which may go on after it,
 * and the Mac has to stay awake until that command has ended.
 */
export function keepAwake(
  warn: (message: string) => void,
  tool?: string,
  platform?: NodeJS.Platform,
): () => void {
  return startCaffeinate(warn, {
    detached: true,
    ...(tool === undefined ? {} : { tool }),
    ...(platform === undefined ? {} : { platform }),
  });
}
