// The program that runs under a held cap: started from its argv, never through a shell.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';

/** Exit statuses of a command that did not start, as shells report them. */
export const COMMAND_NOT_FOUND = 127;
export const COMMAND_NOT_STARTED = 126;

export type RunningCommand = {
  /** The exit status once the command has ended: 128 + n when signal n ended it. Never rejects. */
  readonly ended: Promise<number>;
  /** Signals the command itself; nothing happens once it has ended. */
  kill(signal: NodeJS.Signals): void;
};

export type StartCommand = (
  argv: readonly string[],
  warn: (message: string) => void,
) => RunningCommand;

/**
 * Starts the command with this process's terminal, environment, working directory and process
 * group, so it can read the keyboard and a Ctrl-C in the terminal reaches it directly.
 */
export const startCommand: StartCommand = ([file = '', ...args], warn) => {
  const child = spawn(file, args, { stdio: 'inherit' });
  const ended = new Promise<number>((resolve) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      // An error of a running command is a failed signal; only a failed start ends it here.
      if (child.pid !== undefined) return;
      warn(`cannot start ${file}: ${error.message}`);
      resolve(error.code === 'ENOENT' ? COMMAND_NOT_FOUND : COMMAND_NOT_STARTED);
    });
    child.once('exit', (code, signal) => {
      resolve(code ?? 128 + (signal === null ? 0 : constants.signals[signal]));
    });
  });
  return { ended, kill: (signal) => void child.kill(signal) };
};

/**
 * True when an interrupt has to be passed on. The terminal sends Ctrl-C to the whole foreground
 * process group, so the command has it already; a second one makes many programs quit at once.
 */
export function mustForward(signal: NodeJS.Signals, hasTerminal: boolean): boolean {
  return signal !== 'SIGINT' || !hasTerminal;
}
