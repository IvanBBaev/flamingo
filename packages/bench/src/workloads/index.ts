import { latency, median, type Latency } from './statistics.ts';
export { PROFILES } from './statistics.ts';
import { canonicalSha256, type RequestEvidence } from '@memfit/contracts';
import { chatCompletion, defaultClock, type ChatResult, type Clock } from '../client/index.ts';
import { CORPUS_SHA256, corpusText } from './corpus/index.ts';

/**
 * The Phase 0 workloads (story P0-04). Each one is a prompt size and token budget, repeated
 * N times; the result is the median, min, max and spread of one metric. Prompt sizes are in
 * tokens as the engine reports them (P0-32), found by the sizing pass in `sizing.ts`.
 */

/** Every accepted name. `DEFAULT_WORKLOADS` is what runs when none is named. */
export const WORKLOAD_NAMES = [
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
  'prefill-cold-4k',
  'prefill-cold-16k',
  'ttft-warm-8k',
  'ttft-warm-32k',
] as const;

export type WorkloadName = (typeof WORKLOAD_NAMES)[number];

/** Selected by the runner, the matrix, the dry run and the CLI when no workload is named. */
export const DEFAULT_WORKLOADS: readonly WorkloadName[] = [
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
];

export type Metric = 'decode' | 'prefill' | 'ttft';

export type WorkloadSpec = {
  readonly name: WorkloadName;
  /**
   * Context the workload is named after (`decode-8k`: 8192 tokens). Its prompt is sized in
   * tokens by the sizing pass (P0-32); null for `sustained`, which keeps a short fixed prompt.
   */
  readonly nominalCtx: number | null;
  /** Prompt words of an unsized workload; null for the sized ones. */
  readonly fixedWords: number | null;
  readonly maxTokens: number;
  readonly metric: Metric;
  readonly unit: 'tok/s' | 'ms';
  /** Cache state the workload is defined for; `--cache` overrides it. */
  readonly defaultCache: 'cold' | 'warm';
};

const sized = (name: WorkloadName, nominalCtx: number, maxTokens: number, metric: Metric) =>
  ({
    name,
    nominalCtx,
    fixedWords: null,
    maxTokens,
    metric,
    unit: metric === 'ttft' ? 'ms' : 'tok/s',
    defaultCache: metric === 'prefill' ? 'cold' : 'warm',
  }) as const satisfies WorkloadSpec;

export const WORKLOADS: Readonly<Record<WorkloadName, WorkloadSpec>> = {
  'decode-8k': sized('decode-8k', 8192, 256, 'decode'),
  'decode-32k': sized('decode-32k', 32768, 256, 'decode'),
  'prefill-cold-12k': sized('prefill-cold-12k', 12288, 1, 'prefill'),
  'ttft-warm-16k': sized('ttft-warm-16k', 16384, 1, 'ttft'),
  sustained: {
    name: 'sustained',
    nominalCtx: null,
    fixedWords: 64,
    maxTokens: 1024,
    metric: 'decode',
    unit: 'tok/s',
    defaultCache: 'warm',
  },
  // Not in DEFAULT_WORKLOADS: they run only when named (P0-43).
  'prefill-cold-4k': sized('prefill-cold-4k', 4096, 1, 'prefill'),
  'prefill-cold-16k': sized('prefill-cold-16k', 16384, 1, 'prefill'),
  'ttft-warm-8k': sized('ttft-warm-8k', 8192, 1, 'ttft'),
  'ttft-warm-32k': sized('ttft-warm-32k', 32768, 1, 'ttft'),
};

/** Tokens kept free for the chat template and the request label below the nominal context. */
export const TEMPLATE_RESERVE_TOKENS = 64;

/**
 * Reported prompt tokens a sized workload aims at: the nominal context minus the output
 * budget and the template reserve (`decode-8k`: 8192 - 256 - 64 = 7872). Null when unsized.
 */
export function promptTarget(spec: WorkloadSpec): number | null {
  return spec.nominalCtx === null
    ? null
    : spec.nominalCtx - spec.maxTokens - TEMPLATE_RESERVE_TOKENS;
}

/** Prompt words at one word per token: the fixed words, or the target as the fallback size. */
export function nominalWords(spec: WorkloadSpec): number {
  return promptTarget(spec) ?? spec.fixedWords ?? 1;
}

/**
 * True if the workload fits into a context of `ctx` tokens: a sized workload when its nominal
 * context does, `sustained` when its words, budget and the template reserve do.
 */
export function fitsContext(spec: WorkloadSpec, ctx: number): boolean {
  if (spec.nominalCtx !== null) return spec.nominalCtx <= ctx;
  return nominalWords(spec) + spec.maxTokens + TEMPLATE_RESERVE_TOKENS <= ctx;
}

/** A measured request's prompt may lie at most this far, in percent, below the target. */
export const MEASURED_BAND_PCT = 2;

/** Reported prompt counts a measured request of a sized workload must stay within. */
export function measuredBand(target: number): { readonly min: number; readonly max: number } {
  return { min: Math.ceil((target * (100 - MEASURED_BAND_PCT)) / 100), max: target };
}

/** The result of the sizing pass for one sized workload (P0-32). */
export type PromptSize = {
  readonly nominalCtx: number;
  readonly target: number;
  /** Prompt words that give the target, or the one-word-per-token fallback. */
  readonly words: number;
  /** Null when the engine's reported counts confirmed the size; otherwise the INVALID reason. */
  readonly reason: string | null;
  /** Confirmation and correction requests the pass sent for this workload. */
  readonly requests: number;
  /** Tokens per word of the confirmed prompt, without the template; absent when unconfirmed. */
  readonly tokensPerWord?: number;
  /** Prompt tokens the chat template adds, from the calibration; absent when unconfirmed. */
  readonly templateTokens?: number;
};

/** Follows the label on the first line of a prompt. */
const LABEL_LINE_REST = ['names', 'this', 'request.'] as const;

/**
 * Deterministic prompt of exactly `words` whitespace-separated words: a line that names the
 * request, then corpus passages (P0-42). The label is the first word, so no two requests of a
 * run share a prefix (no prompt-cache hit).
 */
export function buildPrompt(label: string, words: number): string {
  const line = [label, ...LABEL_LINE_REST].slice(0, Math.max(1, words));
  const text = corpusText(label, words - line.length);
  return text === '' ? line.join(' ') : `${line.join(' ')}\n${text}`;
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
  words: number = nominalWords(spec),
): WorkloadPrompts {
  return {
    warmup: cache === 'warm' ? buildPrompt(`${spec.name}-warmup`, WARMUP.words) : null,
    reps: Array.from({ length: reps }, (_, rep) =>
      buildPrompt(requestLabel(spec, offset + rep), words),
    ),
  };
}

/** First word of the measured request with this zero-based index; errors name it too. */
function requestLabel(spec: WorkloadSpec, index: number): string {
  return `${spec.name}-r${index + 1}`;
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
        // Reasoning and content events both count, as both do in the usage.
        throw new Error(
          `${spec.name}: event count ${times.length} differs from completion token usage ${result.completionTokens}`,
        );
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
  /** The sizing pass's result for a sized workload; without it the prompt is nominal. */
  readonly size?: PromptSize;
  /** Called before each request is sent: tells the warm-up from the measured ones. */
  readonly onRequest?: (kind: 'warm-up' | 'measured') => void;
};

/** A rate the engine reported for one request, next to memfit's own for the same request. */
export type EngineRate = {
  readonly tps: number;
  /** Engine against memfit in percent, positive when the engine claims more; null without ours. */
  readonly diffPct: number | null;
};

export type AnswerEvidence = Pick<
  ChatResult,
  'reasoningEvents' | 'firstAnswerMs' | 'cachedTokens'
> & {
  readonly engineDecode: EngineRate | null;
  readonly enginePrefill: EngineRate | null;
};

function engineRate(tps: number | null, tokens: number, ms: number): EngineRate | null {
  if (tps === null || tps <= 0) return null;
  const own = tokens > 0 && ms > 0 ? (tokens * 1000) / ms : null;
  return { tps, diffPct: own === null ? null : (tps / own - 1) * 100 };
}

/** What one measured request's stream and the engine's counters showed. */
export function answerEvidence(result: ChatResult): AnswerEvidence {
  const { engine, tokenTimesMs: times } = result;
  // One token has no decode time: an engine's rate for it is a division by almost zero.
  const decoded = (engine.predictedN ?? times.length) > 1 ? engine.predictedPerSecond : null;
  return {
    reasoningEvents: result.reasoningEvents,
    firstAnswerMs: result.firstAnswerMs,
    cachedTokens: result.cachedTokens,
    engineDecode: engineRate(decoded, times.length - 1, (times.at(-1) ?? 0) - (times[0] ?? 0)),
    // The engine's rate covers the tokens it evaluated, so ours leaves cached ones out too.
    enginePrefill: engineRate(
      engine.promptPerSecond,
      (result.promptTokens ?? 0) - (result.cachedTokens ?? 0),
      result.ttftMs,
    ),
  };
}

export type WorkloadRun = {
  readonly workloadMs: number;
  readonly latencies: Latency[];
  readonly requests: { ttftMs: number; loadMs: number | null; prefillMs: number | null }[];
  /** What each measured request's stream showed; `requestEvidence` summarises it. */
  readonly answers: readonly AnswerEvidence[];
  readonly spec: WorkloadSpec;
  readonly promptSha256: string;
  readonly results: Summary;
  /** Smallest and largest prompt count the measured requests reported; null without usage. */
  readonly promptTokens: { readonly min: number; readonly max: number } | null;
};

function rateEvidence(rates: readonly (EngineRate | null)[]): RequestEvidence['engineDecode'] {
  const reported = rates.filter((rate) => rate !== null);
  if (reported.length === 0) return null;
  const diffs = reported.flatMap((rate) => rate.diffPct ?? []);
  return {
    medianTps: round3(median(reported.map((rate) => rate.tps))),
    maxDiffPct:
      diffs.length === 0
        ? null
        : round3(diffs.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a))),
  };
}

/**
 * The record's `requests` for the runs of one workload (one run per launch), over all their
 * measured requests; undefined without any.
 */
export function requestEvidence(
  runs: readonly WorkloadRun[],
  size: PromptSize | undefined,
): RequestEvidence | undefined {
  const answers = runs.flatMap((run) => run.answers);
  if (answers.length === 0) return undefined;
  const reasoning = answers.map((answer) => answer.reasoningEvents);
  const firstAnswers = answers.flatMap((answer) => answer.firstAnswerMs ?? []);
  const cached = answers.flatMap((answer) => answer.cachedTokens ?? []);
  return {
    reasoningEvents: { min: Math.min(...reasoning), max: Math.max(...reasoning) },
    firstAnswerMedianMs: firstAnswers.length === 0 ? null : round3(median(firstAnswers)),
    cachedTokensMax: cached.length === 0 ? null : Math.max(...cached),
    engineDecode: rateEvidence(answers.map((answer) => answer.engineDecode)),
    enginePrefill: rateEvidence(answers.map((answer) => answer.enginePrefill)),
    corpusSha256: CORPUS_SHA256,
    tokensPerWord: size?.tokensPerWord ?? null,
    templateTokens: size?.templateTokens ?? null,
  };
}

/** Rejects a measured request whose prompt the engine cut: it measured another prompt. */
export function checkNotTruncated(spec: WorkloadSpec, result: ChatResult): void {
  if (result.truncated) throw new Error(`${spec.name}: the engine truncated the prompt`);
}

/**
 * Rejects a measured request that reused a cached prefix: its prefill and first token are
 * faster than the prompt size says. The chat template before the label may be reused.
 */
export function checkNotCached(spec: WorkloadSpec, request: string, cached: number | null): void {
  if (cached !== null && cached > TEMPLATE_RESERVE_TOKENS) {
    throw new Error(
      `${spec.name}: request ${request} reused ${cached} cached prompt tokens, ` +
        `at most ${TEMPLATE_RESERVE_TOKENS} allowed; turn off the engine's prompt cache`,
    );
  }
}

/**
 * Rejects a measured request of a confirmed size whose reported prompt count lies outside
 * the band, as the client rejects an incomplete stream. An unconfirmed size is already
 * INVALID; its counts are only recorded.
 */
export function checkPromptBand(
  spec: WorkloadSpec,
  size: PromptSize | undefined,
  reported: number | null,
): void {
  if (size === undefined || size.reason !== null) return;
  const { min, max } = measuredBand(size.target);
  if (reported === null || reported < min || reported > max) {
    throw new Error(
      `${spec.name}: prompt of ${reported ?? 'unreported'} tokens outside ${min}..${max}`,
    );
  }
}

/** Sends the warm-up (if any) and N timed requests, one at a time. */
export async function runWorkload(
  spec: WorkloadSpec,
  options: WorkloadRunOptions,
): Promise<WorkloadRun> {
  if (!Number.isInteger(options.reps) || options.reps < 1) {
    throw new Error(`reps must be a positive integer, got ${options.reps}`);
  }
  const prompts = workloadPrompts(
    spec,
    options.reps,
    options.cache,
    options.offset,
    options.size?.words,
  );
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
    options.onRequest?.('warm-up');
    await chatCompletion(
      options.apiBase,
      { prompt: prompts.warmup, maxTokens: WARMUP.maxTokens },
      client,
    );
  }
  const latencies: Latency[] = [];
  const answers: AnswerEvidence[] = [];
  const requests: WorkloadRun['requests'] = [];
  const perRep: number[] = [];
  const counts: number[] = [];
  for (const [rep, prompt] of prompts.reps.entries()) {
    options.onRequest?.('measured');
    const result = await chatCompletion(
      options.apiBase,
      { prompt, maxTokens: spec.maxTokens },
      client,
    );
    checkNotTruncated(spec, result);
    checkNotCached(spec, requestLabel(spec, (options.offset ?? 0) + rep), result.cachedTokens);
    checkPromptBand(spec, options.size, result.promptTokens);
    if (result.promptTokens !== null) counts.push(result.promptTokens);
    requests.push({
      ttftMs: result.ttftMs,
      loadMs: result.loadMs ?? null,
      prefillMs: result.prefillMs ?? null,
    });
    answers.push(answerEvidence(result));
    perRep.push(measure(spec, result));
    latencies.push(latency(result.ttftMs, result.totalMs, result.tokenTimesMs));
  }
  if (firstRequest === undefined) throw new Error('workload sent no requests');
  return {
    spec,
    latencies,
    requests,
    answers,
    workloadMs: lastResponse - firstRequest,
    promptSha256: promptSha256(prompts),
    results: summarize(perRep, spec.unit),
    promptTokens: counts.length ? { min: Math.min(...counts), max: Math.max(...counts) } : null,
  };
}
