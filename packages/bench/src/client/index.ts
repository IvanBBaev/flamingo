import { performance } from 'node:perf_hooks';

/**
 * OpenAI-compatible chat client for `bench`. It keeps its own clock: our clock is
 * authoritative for headline numbers (engine-contract §5), engine timings are not read here.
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

export type ChatResult = {
  readonly loadMs?: number | null;
  readonly prefillMs?: number | null;
  /** Time to the first content event; for a non-streamed request, the full response time. */
  readonly ttftMs: number;
  readonly totalMs: number;
  /** Arrival time of every content event, relative to the request start. */
  readonly tokenTimesMs: readonly number[];
  readonly text: string;
  /**
   * Content of every content event, in order: one entry per streamed token for engines that
   * stream token by token. Streamed responses only (parity compares them without logprobs).
   */
  readonly pieces?: readonly string[];
  /** Prompt tokens as the engine reports them in `usage`, or null without usage. */
  readonly promptTokens: number | null;
  /** Reported by the engine. Content events may contain multiple tokens. */
  readonly completionTokens: number | null;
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
  loadMs?: number;
  prefillMs?: number;
  text: string;
  pieces: string[];
  tokenTimesMs: number[];
  promptTokens: number | null;
  completionTokens: number | null;
  finishReason: string | null;
  logprobs: TokenLogprob[] | null;
};

async function readStream(
  body: ReadableStream<Uint8Array>,
  now: Clock,
  t0: number,
): Promise<ChatResult> {
  const state: Mutable = {
    text: '',
    pieces: [],
    tokenTimesMs: [],
    promptTokens: null,
    completionTokens: null,
    finishReason: null,
    logprobs: null,
  };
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
  if (first === undefined) throw new Error('chat completion: no streamed content');
  return {
    ttftMs: first,
    loadMs: state.loadMs ?? null,
    prefillMs: state.prefillMs ?? null,
    totalMs,
    tokenTimesMs: state.tokenTimesMs,
    text: state.text,
    pieces: state.pieces,
    promptTokens: state.promptTokens,
    completionTokens: state.completionTokens,
    finishReason: state.finishReason,
    logprobs: state.logprobs,
  };
}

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
  const timings = asObject(asObject(json)?.['timings']);
  const load = timings?.['load_ms'];
  const prompt = timings?.['prompt_ms'];
  if (typeof load === 'number' && Number.isFinite(load) && load >= 0) state.loadMs = load;
  if (typeof prompt === 'number' && Number.isFinite(prompt) && prompt >= 0)
    state.prefillMs = prompt;
  readUsage(json, state);
  const choice = firstChoice(json);
  if (choice === undefined) return false;
  if (state.finishReason !== null) throw new Error('chat completion: choice after finish');
  const delta = asObject(choice['delta']);
  const content = delta?.['content'];
  if (typeof content === 'string' && content !== '') {
    // One clock reading per content event, so a step clock in tests is deterministic.
    state.tokenTimesMs.push(now() - t0);
    state.text += content;
    state.pieces.push(content);
  }
  appendLogprobs(choice['logprobs'], state);
  if (typeof choice['finish_reason'] === 'string') state.finishReason = choice['finish_reason'];
  return false;
}

function plainResult(json: unknown, totalMs: number): ChatResult {
  const state: Mutable = {
    text: '',
    pieces: [],
    tokenTimesMs: [],
    promptTokens: null,
    completionTokens: null,
    finishReason: null,
    logprobs: null,
  };
  readUsage(json, state);
  const choice = firstChoice(json);
  const message = asObject(choice?.['message']);
  const content = message?.['content'];
  if (typeof content === 'string') state.text = content;
  appendLogprobs(choice?.['logprobs'], state);
  if (typeof choice?.['finish_reason'] === 'string') state.finishReason = choice['finish_reason'];
  return {
    ttftMs: totalMs,
    totalMs,
    tokenTimesMs: [],
    text: state.text,
    promptTokens: state.promptTokens,
    completionTokens: state.completionTokens,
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

function readUsage(json: unknown, state: Mutable): void {
  const usage = asObject(asObject(json)?.['usage']);
  if (usage === undefined) return;
  if (typeof usage['prompt_tokens'] === 'number') state.promptTokens = usage['prompt_tokens'];
  if (typeof usage['completion_tokens'] === 'number') {
    state.completionTokens = usage['completion_tokens'];
  }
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
