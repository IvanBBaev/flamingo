// `--require-enforced` (P0-60): a cap that is not in force stops the run before an engine starts.
import type { CacheReport } from '../phases/cache/index.ts';
import type { BenchFlags, PhaseOutcome } from './types.ts';

/** The cap that `--require-enforced` asks for is not in force; no engine was started. */
export class EnforcementRequiredError extends Error {
  override readonly name = 'EnforcementRequiredError';
}

/** Throws unless the cap is in force and verified. Does nothing without `--require-enforced`. */
export function requireEnforcement(flags: BenchFlags, outcome: PhaseOutcome<CacheReport>): void {
  if (flags.requireEnforced !== true || flags.enforcedGb === undefined) return;
  let why: string | undefined;
  if (outcome.status === 'not-run') why = outcome.reason;
  else {
    why = outcome.report.reasons?.find((reason) => reason.startsWith('enforcement: '));
    if (why === undefined && outcome.report.enforcement.mode === 'enforced') return;
  }
  why ??= `enforcement: ${flags.enforcedGb} GB requested, not applied`;
  throw new EnforcementRequiredError(`--require-enforced: no engine started. ${why}`);
}
