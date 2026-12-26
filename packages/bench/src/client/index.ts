import { performance } from 'node:perf_hooks';

/**
 * OpenAI-compatible chat client for `bench`. It keeps its own clock: our clock is
 * authoritative for headline numbers (engine-contract §5); the engine's own counters are read
 * as evidence next to them.
 * It only talks to loopback (overview §3 rule 3).
 */

/** Milliseconds from an arbitrary origin; monotonic. Injected in tests. */
export type Clock = () => number;

export const defaultClock: Clock = () => performance.now();

export type ChatRequest = {
  readonly prompt: string;
  readonly maxTokens: number;
  /** Stream with SSE (default) or ask for one JSON response. */
  readonly stream?: boolean;
  /** Ask for logprobs with this many alternatives per token (at least 1). */
  readonly topLogprobs?: number;
  readonly seed?: number;
  readonly model?: string;
};

export type TokenLogprob = {
  readonly token: string;
  readonly logprob: number;
  readonly top: readonly { readonly token: string; readonly logprob: number }[];
};

/** The engine's own counts and rates from `timings`; null where it reports none. */
export type EngineCounters = {
  /** Prompt tokens the engine evaluated; llama.cpp leaves cached ones out. */
  readonly promptN: number | null;
  readonly predictedN: number | null;
  readonly promptPerSecond: number | null;
  readonly predictedPerSecond: number | null;
};

export type ChatResult = {
  readonly loadMs?: number | null;
  readonly prefillMs?: number | null;
  /**
   * Time to the first generated-token event, reasoning or content; for a non-streamed
   * request, the full response time.
   */
  readonly ttftMs: number;
  readonly totalMs: number;
  /**
   * Time to the first content event, or null if the answer has no content (the token budget
   * ended during the reasoning). For a non-streamed request, the full response time.
   */
  readonly firstAnswerMs: number | null;
  /**
   * Arrival time of every generated-token event, reasoning and content, relative to the
   * request start.
   */
  readonly tokenTimesMs: readonly number[];
  /** Streamed events that carried reasoning; 0 for a non-streamed request. */
  readonly reasoningEvents: number;
  /** Content only; reasoning is timed and counted, never kept. */
  readonly text: string;
  /**
   * Content of every content event, in order: one entry per streamed token for engines that
   * stream token by token. Streamed responses only (parity compares them without logprobs).
   */
  readonly pieces?: readonly string[];
  /** Prompt tokens as the engine reports them in `usage`, or null without usage. */
  readonly promptTokens: number | null;
  /**
   * Prompt tokens the engine took from its prompt cache, or null when it reports none. The
   * larger one if `usage` and `timings` disagree.
   */
  readonly cachedTokens: number | null;
  readonly engine: EngineCounters;
  /** Reported by the engine, reasoning included. An event may contain multiple tokens. */
  readonly completionTokens: number | null;
  /** The engine reported that it cut the prompt (`truncated: true`). */
  readonly truncated: boolean;
  readonly finishReason: string | null;
  readonly logprobs: readonly TokenLogprob[] | null;
};

export type ClientOptions = {
  readonly now?: Clock;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Throws unless `url` is plain HTTP on a loopback host. */
export function assertLoopback(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`bench talks to loopback engines only, not ${parsed.origin}`);
  }
  return parsed;
}

/** Joins a base URL (with the recipe's basePath) and an API path. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** `GET <baseUrl>/<path>` and return the status; network errors give 0. */
export async function getStatus(url: string, options: ClientOptions = {}): Promise<number> {
  assertLoopback(url);
  try {
    const response = await fetch(url, { signal: requestSignal(options) });
    await response.body?.cancel();
    return response.status;
  } catch {
    return 0;
  }
}

/**
 * `POST <apiBase>/chat/completions`. `apiBase` already includes the recipe's basePath,
 * e.g. `http://127.0.0.1:8080/v1`.
 */
export async function chatCompletion(
  apiBase: string,
  request: ChatRequest,
  options: ClientOptions = {},
): Promise<ChatResult> {
  const url = joinUrl(apiBase, 'chat/completions');
  assertLoopback(url);
  const now = options.now ?? defaultClock;
  const stream = request.stream ?? true;
  const body: Record<string, unknown> = {
    model: request.model ?? 'memfit-bench',
    messages: [{ role: 'user', content: request.prompt }],
    max_tokens: request.maxTokens,
    temperature: 0,
    stream,
  };
  if (stream) body['stream_options'] = { include_usage: true };
  if (request.seed !== undefined) body['seed'] = request.seed;
  if (request.topLogprobs !== undefined) {
    body['logprobs'] = true;
    body['top_logprobs'] = Math.max(1, request.topLogprobs);
  }

  const t0 = now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream, application/json' },
    body: JSON.stringify(body),
    signal: requestSignal(options),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(`chat completion failed: HTTP ${response.status} ${detail}`);
  }
  if (!stream) {
    const json = (await response.json()) as unknown;
    const totalMs = now() - t0;
    return plainResult(json, totalMs);
  }
  if (response.body === null) throw new Error('chat completion: empty stream');
  return readStream(response.body, now, t0);
}

function requestSignal(options: ClientOptions): AbortSignal | undefined {
  const signals: AbortSignal[] = [];
  if (options.signal !== undefined) signals.push(options.signal);
  if (options.timeoutMs !== undefined) signals.push(AbortSignal.timeout(options.timeoutMs));
  return signals.length === 0 ? undefined : AbortSignal.any(signals);
}

type Mutable = {
  usageCached: number | null;
  timingsCached: number | null;
  engine: EngineCounters;
  loadMs: number | null;
  prefillMs: number | null;
  text: string;
  pieces: string[];
  tokenTimesMs: number[];
  firstAnswerMs: number | null;
  reasoningEvents: number;
  truncated: boolean;
  promptTokens: number | null;
  completionTokens: number | null;
  finishReason: string | null;
  logprobs: TokenLogprob[] | null;
};

function emptyState(): Mutable {
  return {
    loadMs: null,
    prefillMs: null,
    usageCached: null,
    timingsCached: null,
    engine: { promptN: null, predictedN: null, promptPerSecond: null, predictedPerSecond: null },
    text: '',
    pieces: [],
    tokenTimesMs: [],
    firstAnswerMs: null,
    reasoningEvents: 0,
    truncated: false,
    promptTokens: null,
    completionTokens: null,
    finishReason: null,
    logprobs: null,
  };
}

async function readStream(
  body: ReadableStream<Uint8Array>,
  now: Clock,
  t0: number,
): Promise<ChatResult> {
  const state = emptyState();
  const decoder = new TextDecoder();
  let buffered = '';
  let done = false;
  const reader = body.getReader();
  try {
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffered = (buffered + decoder.decode(chunk.value, { stream: true })).replace(/\r\n/g, '\n');
      let boundary = buffered.indexOf('\n\n');
      while (boundary !== -1 && !done) {
        const event = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        done = handleEvent(event, state, now, t0);
        boundary = buffered.indexOf('\n\n');
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const totalMs = now() - t0;
  if (!done) throw new Error('chat completion: stream ended before [DONE]');
  if (state.finishReason !== 'length' && state.finishReason !== 'stop') {
    throw new Error(`chat completion: invalid finish reason: ${state.finishReason ?? 'missing'}`);
  }
  const first = state.tokenTimesMs[0];
  if (first === undefined) throw new Error('chat completion: the answer has no generated token');
  return {
    ttftMs: first,
    loadMs: state.loadMs,
    prefillMs: state.prefillMs,
    totalMs,
    firstAnswerMs: state.firstAnswerMs,
    tokenTimesMs: state.tokenTimesMs,
    reasoningEvents: state.reasoningEvents,
    text: state.text,
    pieces: state.pieces,
    promptTokens: state.promptTokens,
    cachedTokens: cachedTokens(state),
    engine: state.engine,
    completionTokens: state.completionTokens,
    truncated: state.truncated,
    finishReason: state.finishReason,
    logprobs: state.logprobs,
  };
}

/** Where engines put streamed reasoning; one that sends both sends the same text twice. */
const REASONING_KEYS = ['reasoning_content', 'reasoning'] as const;

/** Handles one SSE event; returns true on `[DONE]`. */
function handleEvent(event: string, state: Mutable, now: Clock, t0: number): boolean {
  const data = event
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (data === '') return false;
  if (data === '[DONE]') return true;
  const json = JSON.parse(data) as unknown;
  if (asObject(json)?.['error'] != null) throw new Error('chat completion: stream error');
  readTimings(json, state);
  readUsage(json, state);
  if (asObject(json)?.['truncated'] === true) state.truncated = true;
  const choice = firstChoice(json);
  if (choice === undefined) return false;
  if (state.finishReason !== null) throw new Error('chat completion: choice after finish');
  const delta = asObject(choice['delta']);
  const content = delta?.['content'];
  const hasContent = typeof content === 'string' && content !== '';
  const hasReasoning = REASONING_KEYS.some((key) => {
    const reasoning = delta?.[key];
    return typeof reasoning === 'string' && reasoning !== '';
  });
  if (hasContent || hasReasoning) {
    // One clock reading per event, so a step clock in tests is deterministic.
    const at = now() - t0;
    state.tokenTimesMs.push(at);
    if (hasReasoning) state.reasoningEvents += 1;
    if (hasContent) {
      state.firstAnswerMs ??= at;
      state.text += content;
      state.pieces.push(content);
    }
  }
  appendLogprobs(choice['logprobs'], state);
  if (typeof choice['finish_reason'] === 'string') state.finishReason = choice['finish_reason'];
  return false;
}

function plainResult(json: unknown, totalMs: number): ChatResult {
  const state = emptyState();
  readTimings(json, state);
  readUsage(json, state);
  if (asObject(json)?.['truncated'] === true) state.truncated = true;
  const choice = firstChoice(json);
  const message = asObject(choice?.['message']);
  const content = message?.['content'];
  if (typeof content === 'string') state.text = content;
  appendLogprobs(choice?.['logprobs'], state);
  if (typeof choice?.['finish_reason'] === 'string') state.finishReason = choice['finish_reason'];
  return {
    ttftMs: totalMs,
    totalMs,
    firstAnswerMs: state.text === '' ? null : totalMs,
    tokenTimesMs: [],
    reasoningEvents: 0,
    text: state.text,
    promptTokens: state.promptTokens,
    cachedTokens: cachedTokens(state),
    engine: state.engine,
    completionTokens: state.completionTokens,
    truncated: state.truncated,
    finishReason: state.finishReason,
    logprobs: state.logprobs,
  };
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstChoice(json: unknown): Record<string, unknown> | undefined {
  const choices = asObject(json)?.['choices'];
  return Array.isArray(choices) ? asObject(choices[0]) : undefined;
}

function reported(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function reportedCount(value: unknown): number | null {
  return Number.isSafeInteger(value) ? reported(value) : null;
}

/** With per-token timings every event carries them; the last ones count. */
function readTimings(json: unknown, state: Mutable): void {
  const timings = asObject(asObject(json)?.['timings']);
  if (timings === undefined) return;
  state.loadMs = reported(timings['load_ms']) ?? state.loadMs;
  state.prefillMs = reported(timings['prompt_ms']) ?? state.prefillMs;
  state.timingsCached = reportedCount(timings['cache_n']) ?? state.timingsCached;
  state.engine = {
    promptN: reportedCount(timings['prompt_n']) ?? state.engine.promptN,
    predictedN: reportedCount(timings['predicted_n']) ?? state.engine.predictedN,
    promptPerSecond: reported(timings['prompt_per_second']) ?? state.engine.promptPerSecond,
    predictedPerSecond:
      reported(timings['predicted_per_second']) ?? state.engine.predictedPerSecond,
  };
}

function cachedTokens({ usageCached, timingsCached }: Mutable): number | null {
  if (usageCached === null) return timingsCached;
  return Math.max(usageCached, timingsCached ?? 0);
}

function readUsage(json: unknown, state: Mutable): void {
  const usage = asObject(asObject(json)?.['usage']);
  if (usage === undefined) return;
  if (typeof usage['prompt_tokens'] === 'number') state.promptTokens = usage['prompt_tokens'];
  if (typeof usage['completion_tokens'] === 'number') {
    state.completionTokens = usage['completion_tokens'];
  }
  const details = asObject(usage['prompt_tokens_details']);
  state.usageCached = reportedCount(details?.['cached_tokens']) ?? state.usageCached;
}

function appendLogprobs(value: unknown, state: Mutable): void {
  const content = asObject(value)?.['content'];
  if (!Array.isArray(content)) return;
  for (const entry of content) {
    const item = asObject(entry);
    if (item === undefined) continue;
    const token = item['token'];
    const logprob = item['logprob'];
    if (typeof token !== 'string' || typeof logprob !== 'number') continue;
    const top: { token: string; logprob: number }[] = [];
    const alternatives = item['top_logprobs'];
    if (Array.isArray(alternatives)) {
      for (const alternative of alternatives) {
        const alt = asObject(alternative);
        if (typeof alt?.['token'] === 'string' && typeof alt['logprob'] === 'number') {
          top.push({ token: alt['token'], logprob: alt['logprob'] });
        }
      }
    }
    (state.logprobs ??= []).push({ token, logprob, top });
  }
}
