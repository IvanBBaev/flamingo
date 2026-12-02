// Every process host-probe's hardware probe starts goes through this file: argv arrays only,
// never a shell. (The package graph keeps host-probe off @memfit/footprint, so this is a small
// copy of footprint's runner, not a shared one.)
import { execFile } from 'node:child_process';

/** Outcome of one tool run. A missing tool is a value; `stdout` is kept on `failed` too. */
export type RunResult = {
  readonly status: 'ok' | 'missing' | 'failed';
  readonly stdout: string;
  /** Empty when `ok`; otherwise a one-line reason. */
  readonly detail: string;
};

export type RunCommand = (file: string, args: readonly string[]) => Promise<RunResult>;

/** The real runner: `execFile` with an argv array and a 10 s timeout. Never rejects. */
export const runCommand: RunCommand = (file, args) =>
  new Promise((resolve) => {
    try {
      execFile(
        file,
        [...args],
        { timeout: 10_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve({ status: 'ok', stdout, detail: '' });
            return;
          }
          const code = (error as NodeJS.ErrnoException).code;
          resolve({
            status: code === 'ENOENT' || code === 'EACCES' ? 'missing' : 'failed',
            stdout: typeof stdout === 'string' ? stdout : '',
            detail: `${file}: ${stderr.trim().split('\n')[0] || error.message}`,
          });
        },
      );
    } catch (error) {
      resolve({ status: 'failed', stdout: '', detail: `${file}: ${String(error)}` });
    }
  });
