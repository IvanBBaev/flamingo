import type { BenchFailure, MemorySeries } from '@memfit/contracts';
import { getStatus, type Clock } from '../client/index.ts';
import type { WorkloadSpec } from '../workloads/index.ts';
import type { LaunchedEngine } from './index.ts';

/** How an engine ended: the `exit` field of a failure document. */
export type EngineExit = BenchFailure['exit'];
export type FailurePhase = BenchFailure['phase'];

/** An engine process that ended by itself before it was healthy, or never became healthy. */
export class EngineDeathError extends Error {
  readonly exit: EngineExit;
  /** The launch argv as a record stores it. */
  readonly argv: readonly string[];
  /** The last stderr output as the launcher kept it; it can name the home directory. */
  readonly stderrTail: string;

  constructor(message: string, exit: EngineExit, argv: readonly string[], stderrTail = '') {
    super(message);
    this.name = 'EngineDeathError';
    this.exit = exit;
    this.argv = argv;
    this.stderrTail = stderrTail;
  }
}

/** The exit of a process from the two values Node reports. */
export function exitOf(code: number | null, signal: string | null): EngineExit {
  return signal === null ? { class: 'exit-code', code: code ?? 0 } : { class: 'signal', signal };
}

export function describeExit(exit: EngineExit): string {
  switch (exit.class) {
    case 'exit-code':
      return `exit code ${exit.code}`;
    case 'signal':
      return `signal ${exit.signal}`;
    case 'timeout':
      return 'no answer within the time limit';
    case 'refused':
      return 'the server no longer answers, exit status unknown';
    case 'killed-by-jetsam':
      return `killed by the system for memory (jetsam: ${exit.reason})`;
  }
}

/** The series of a run that has none: sampling failed, or the engine never got a pid. */
export const NO_SAMPLES: MemorySeries = {
  source: 'rss-proxy',
  residency: 'unknown',
  hz: 0,
  samples: [],
  peakCp6Bytes: 0,
};

const PROBE_TIMEOUT_MS = 5000;
/** The connection drops slightly before Node reports the exit; a loaded host needs longer. */
const EXIT_GRACE_MS = 5000;

const TIMEOUT_CODES = new Set(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

function isTimeout(error: unknown): boolean {
  for (let e = error; e instanceof Error; e = e.cause) {
    if (e.name === 'TimeoutError') return true;
    if ('code' in e && typeof e.code === 'string' && TIMEOUT_CODES.has(e.code)) return true;
  }
  return false;
}

async function within<T>(pending: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([pending, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether the engine is gone after a failed request, and how. Null when it still answers: the
 * error is then an ordinary one. Call it before `engine.stop()`, whose own signal would
 * otherwise be taken for the engine's end.
 */
export async function engineDeath(
  engine: LaunchedEngine,
  error?: unknown,
): Promise<EngineExit | null> {
  const seen = engine.exited === undefined ? null : await within(engine.exited, 0);
  const classify = engine.classify ?? ((exit: EngineExit) => Promise.resolve(exit));
  if (seen !== null) return classify(seen);
  if (isTimeout(error)) return { class: 'timeout' };
  if ((await getStatus(engine.baseUrl, { timeoutMs: PROBE_TIMEOUT_MS })) !== 0) return null;
  const late = engine.exited === undefined ? null : await within(engine.exited, EXIT_GRACE_MS);
  return classify(late ?? { class: 'refused' });
}

/**
 * Tells a death during the warm-up from one during a measured request. `runWorkload` reads the
 * clock when it sends its first request, and takes `maxTokens` from the spec again for every
 * measured one; the warm-up has a size of its own. Pass it the `spec` and `now` returned here.
 */
export function watchRequests(
  spec: WorkloadSpec,
  now: Clock,
): { readonly spec: WorkloadSpec; readonly now: Clock; measuring(): boolean } {
  const { maxTokens } = spec;
  let sent = false;
  let measuring = false;
  return {
    spec: Object.defineProperty({ ...spec }, 'maxTokens', {
      enumerable: true,
      get: () => {
        measuring ||= sent;
        return maxTokens;
      },
    }),
    now: () => {
      sent = true;
      return now();
    },
    measuring: () => measuring,
  };
}
