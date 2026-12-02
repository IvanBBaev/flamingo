import { spawn } from 'node:child_process';
import type { Recipe } from '@memfit/contracts';

export type ProbeOptions = {
  /** Working directory for a relative argv[0] (source builds). */
  cwd?: string;
  /** Give up after this long; defaults to 10 s. */
  timeoutMs?: number;
};

const PROBE_TIMEOUT_MS = 10_000;
const MAX_OUTPUT = 64 * 1024;

/** Runs argv without a shell and resolves with stdout and stderr together, or null. */
function runForOutput(argv: readonly string[], options: ProbeOptions): Promise<string | null> {
  const [command, ...args] = argv;
  if (command === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const settle = (value: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      settle(null);
    }, options.timeoutMs ?? PROBE_TIMEOUT_MS);
    const keep = (chunk: Buffer): void => {
      if (output.length < MAX_OUTPUT) output += chunk.toString('utf8');
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', () => settle(null));
    child.once('close', () => settle(output));
  });
}

/**
 * Runs the recipe's `versionProbe.argv` and returns the first capture group of `pattern`
 * applied to stdout and stderr. A missing binary, a timeout or output without a match gives
 * `null`; this function never throws.
 */
export async function probeVersion(
  recipe: Recipe,
  options: ProbeOptions = {},
): Promise<string | null> {
  try {
    const output = await runForOutput(recipe.versionProbe.argv, options);
    if (output === null) return null;
    const match = output.match(new RegExp(recipe.versionProbe.pattern, 'm'));
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}
