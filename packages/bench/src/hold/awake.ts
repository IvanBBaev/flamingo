// Keeps the Mac awake while a cap is held, like `preventSleep` of the matrix runner.
import { spawn } from 'node:child_process';

/**
 * Starts `caffeinate` for this process and returns the function that stops it. It gets its own
 * process group: a Ctrl-C in the terminal goes to the held command, which may go on after it,
 * and the Mac has to stay awake until that command has ended. `-w` ends it with this process.
 */
export function keepAwake(
  warn: (message: string) => void,
  tool = '/usr/bin/caffeinate',
  platform: NodeJS.Platform = process.platform,
): () => void {
  if (platform !== 'darwin') return () => undefined;
  const child = spawn(tool, ['-i', '-w', String(process.pid)], {
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', (error) => warn(`caffeinate: ${error.message}`));
  return () => {
    child.kill();
  };
}
