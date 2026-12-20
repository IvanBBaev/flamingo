import { latency, type Latency } from './statistics.ts';
export { PROFILES } from './statistics.ts';
import { canonicalSha256 } from '@memfit/contracts';
import { chatCompletion, defaultClock, type ChatResult, type Clock } from '../client/index.ts';

/**
 * The Phase 0 workloads (story P0-04). Each one is a fixed prompt size and token budget,
 * repeated N times; the result is the median, min, max and spread of one metric.
 */

export const WORKLOAD_NAMES = [
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
] as const;

export type WorkloadName = (typeof WORKLOAD_NAMES)[number];

export type Metric = 'decode' | 'prefill' | 'ttft';

export type WorkloadSpec = {
  readonly name: WorkloadName;
  /** Prompt length in words; each word is one token for FakeEngine and close to one elsewhere. */
  readonly promptWords: number;
  readonly maxTokens: number;
  readonly metric: Metric;
  readonly unit: 'tok/s' | 'ms';
  /** Cache state the workload is defined for; `--cache` overrides it. */
  readonly defaultCache: 'cold' | 'warm';
};

export const WORKLOADS: Readonly<Record<WorkloadName, WorkloadSpec>> = {
  'decode-8k': {
    name: 'decode-8k',
    promptWords: 8000,
    maxTokens: 256,
    metric: 'decode',
    unit: 'tok/s',
    defaultCache: 'warm',
  },
  'decode-32k': {
    name: 'decode-32k',
    promptWords: 32000,
    maxTokens: 256,
    metric: 'decode',
    unit: 'tok/s',
    defaultCache: 'warm',
  },
  'prefill-cold-12k': {
    name: 'prefill-cold-12k',
    promptWords: 12000,
    maxTokens: 1,
    metric: 'prefill',
    unit: 'tok/s',
    defaultCache: 'cold',
  },
  'ttft-warm-16k': {
    name: 'ttft-warm-16k',
    promptWords: 16000,
    maxTokens: 1,
    metric: 'ttft',
    unit: 'ms',
    defaultCache: 'warm',
  },
  sustained: {
    name: 'sustained',
    promptWords: 64,
    maxTokens: 1024,
    metric: 'decode',
    unit: 'tok/s',
    defaultCache: 'warm',
  },
};

/** Room left for the chat template's own tokens when checking a workload against `ctx`. */
export const TEMPLATE_MARGIN_TOKENS = 64;

/** True if the workload's prompt and budget fit into a context of `ctx` tokens. */
export function fitsContext(spec: WorkloadSpec, ctx: number): boolean {
  return spec.promptWords + spec.maxTokens + TEMPLATE_MARGIN_TOKENS <= ctx;
}

const WORDS = [
  'the',
  'of',
  'and',
  'to',
  'in',
  'is',
  'that',
  'it',
  'was',
  'for',
  'on',
  'are',
  'as',
  'with',
  'they',
  'at',
  'be',
  'this',
  'have',
  'from',
  'or',
  'one',
  'had',
  'by',
  'word',
  'but',
  'not',
  'what',
  'all',
  'were',
  'we',
  'when',
  'your',
  'can',
  'said',
  'there',
  'use',
  'an',
  'each',
  'which',
  'do',
  'how',
  'their',
  'if',
  'will',
  'up',
  'other',
  'about',
  'out',
  'many',
  'then',
  'them',
  'these',
  'so',
  'some',
  'would',
  'make',
  'like',
  'into',
  'time',
  'has',
  'look',
  'two',
  'more',
] as const;

/**
 * Deterministic prompt of exactly `words` whitespace-separated words. The first word names the
 * workload and the request, so no two requests of a run share a prefix (no prompt-cache hit).
 */
export function buildPrompt(label: string, words: number): string {
  let state = 0x9e3779b9;
  for (let i = 0; i < label.length; i += 1) {
    state = Math.imul(state ^ label.charCodeAt(i), 0x01000193) >>> 0;
  }
  const out: string[] = [label];
  for (let i = 1; i < words; i += 1) {
    // xorshift32
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out.push(WORDS[state % WORDS.length] as string);
  }
  return out.join(' ');
}

/** Short request that loads the weights before a warm workload; its result is discarded. */
export const WARMUP = { words: 64, maxTokens: 1 } as const;

export type WorkloadPrompts = {
  readonly warmup: string | null;
  readonly reps: readonly string[];
};

export function workloadPrompts(
  spec: WorkloadSpec,
  reps: number,
  cache: string = spec.defaultCache,
  offset = 0,
): WorkloadPrompts {
  return {
    warmup: cache === 'warm' ? buildPrompt(`${spec.name}-warmup`, WARMUP.words) : null,
    reps: Array.from({ length: reps }, (_, rep) =>
      buildPrompt(`${spec.name}-r${offset + rep + 1}`, spec.promptWords),
    ),
  };
}

/** sha256 of the canonical JSON of every prompt the workload sends. */
export function promptSha256(prompts: WorkloadPrompts): string {
  return canonicalSha256({ warmup: prompts.warmup, reps: prompts.reps });
}

/** One repetition's value of the workload's metric. */
export function measure(spec: WorkloadSpec, result: ChatResult): number {
  if (result.completionTokens !== spec.maxTokens) {
    throw new Error(
      `${spec.name}: expected ${spec.maxTokens} completion tokens, got ${result.completionTokens ?? 'no usage'}`,
    );
  }
  switch (spec.metric) {
    case 'ttft':
      return result.ttftMs;
    case 'prefill': {
      const tokens = result.promptTokens;
      if (tokens === null || !Number.isSafeInteger(tokens) || tokens <= 0) {
        throw new Error(`${spec.name}: positive integer prompt token usage required`);
      }
      if (result.ttftMs <= 0) throw new Error(`${spec.name}: non-positive TTFT`);
      return (tokens * 1000) / result.ttftMs;
    }
    case 'decode': {
      const times = result.tokenTimesMs;
      if (times.length !== result.completionTokens) {
        throw new Error(`${spec.name}: content event count differs from completion token usage`);
      }
      const first = times[0];
      const last = times[times.length - 1];
      if (times.length < 2 || first === undefined || last === undefined || last <= first) {
        throw new Error(`${spec.name}: fewer than two timed tokens, cannot compute decode rate`);
      }
      return ((result.completionTokens - 1) * 1000) / (last - first);
    }
  }
}

export type Summary = {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly spreadPct: number;
  readonly unit: 'tok/s' | 'ms';
  readonly perRep: number[];
};

/** Rounds to 3 decimals so records stay readable; deterministic for equal inputs. */
export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function summarize(perRep: readonly number[], unit: 'tok/s' | 'ms'): Summary {
  if (perRep.length === 0) throw new Error('summarize: no repetitions');
  const sorted = [...perRep].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] as number)
      : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  const min = sorted[0] as number;
  const max = sorted[sorted.length - 1] as number;
  return {
    median: round3(median),
    min: round3(min),
    max: round3(max),
    spreadPct: median === 0 ? 0 : round3(((max - min) / median) * 100),
    unit,
    perRep: perRep.map(round3),
  };
}

export type WorkloadRunOptions = {
  /** OpenAI base including the recipe's basePath, e.g. `http://127.0.0.1:8080/v1`. */
  readonly apiBase: string;
  readonly reps: number;
  readonly cache?: string;
  readonly offset?: number;
  readonly now?: Clock;
  readonly signal?: AbortSignal;
  readonly requestTimeoutMs?: number;
};

export type WorkloadRun = {
  readonly workloadMs: number;
  readonly latencies: Latency[];
  readonly requests: { ttftMs: number; loadMs: number | null; prefillMs: number | null }[];
  readonly spec: WorkloadSpec;
  readonly promptSha256: string;
  readonly results: Summary;
};

/** Sends the warm-up (if any) and N timed requests, one at a time. */
export async function runWorkload(
  spec: WorkloadSpec,
  options: WorkloadRunOptions,
): Promise<WorkloadRun> {
  if (!Number.isInteger(options.reps) || options.reps < 1) {
    throw new Error(`reps must be a positive integer, got ${options.reps}`);
  }
  const prompts = workloadPrompts(spec, options.reps, options.cache, options.offset);
  // The HTTP client reads its clock immediately before sending and after consuming
  // a response. Capture the outer boundaries including warm-up, excluding prompt setup.
  const now = options.now ?? defaultClock;
  let firstRequest: number | undefined;
  let lastResponse = 0;
  const client = {
    now: () => {
      lastResponse = now();
      firstRequest ??= lastResponse;
      return lastResponse;
    },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.requestTimeoutMs === undefined ? {} : { timeoutMs: options.requestTimeoutMs }),
  };
  if (prompts.warmup !== null) {
    await chatCompletion(
      options.apiBase,
      { prompt: prompts.warmup, maxTokens: WARMUP.maxTokens },
      client,
    );
  }
  const latencies: Latency[] = [];
  const requests: WorkloadRun['requests'] = [];
  const perRep: number[] = [];
  for (const prompt of prompts.reps) {
    const result = await chatCompletion(
      options.apiBase,
      { prompt, maxTokens: spec.maxTokens },
      client,
    );
    requests.push({
      ttftMs: result.ttftMs,
      loadMs: result.loadMs ?? null,
      prefillMs: result.prefillMs ?? null,
    });
    perRep.push(measure(spec, result));
    latencies.push(latency(result.ttftMs, result.totalMs, result.tokenTimesMs));
  }
  if (firstRequest === undefined) throw new Error('workload sent no requests');
  return {
    spec,
    latencies,
    requests,
    workloadMs: lastResponse - firstRequest,
    promptSha256: promptSha256(prompts),
    results: summarize(perRep, spec.unit),
  };
}
