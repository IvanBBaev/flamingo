import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  resolveOptions,
  type FakeEngineOptions,
  type ResolvedFakeEngineOptions,
} from './options.ts';
import { generateTokens, promptTokens, sharedPrefix, type FakeToken } from './tokens.ts';

/** Only loopback; FakeEngine never listens on another interface. */
export const FAKE_ENGINE_HOST = '127.0.0.1';

const DEFAULT_MAX_TOKENS = 16;
const MAX_BODY_BYTES = 64 * 1024 * 1024;

export type FakeEngine = {
  readonly options: ResolvedFakeEngineOptions;
  readonly server: Server;
  /** Bytes allocated and touched for `--rss-mib`. */
  readonly ballastBytes: number;
  /** Listens on loopback and resolves with the bound port. */
  listen(): Promise<number>;
  close(): Promise<void>;
};

type ChatRequest = {
  readonly prompt: string;
  readonly promptTokens: number;
  readonly maxTokens: number;
  readonly stream: boolean;
  readonly includeUsage: boolean;
  readonly logprobs: boolean;
  readonly topLogprobs: number;
};

class BadRequest extends Error {}

/**
 * Creates (but does not start) a FakeEngine HTTP server. `onDeath` ends the process for the
 * `die*` options; without it (in-process use) a dying engine only drops its connections and
 * stops listening.
 */
export function createFakeEngine(
  options: FakeEngineOptions = {},
  onDeath?: () => void,
): FakeEngine {
  const resolved = resolveOptions(options);
  const startedAt = performance.now();
  // Allocated and touched so the process footprint grows for real (--rss-mib).
  const ballast = resolved.rssMib > 0 ? Buffer.alloc(resolved.rssMib * 1024 * 1024, 1) : null;
  const servedModel = resolved.servedModel ?? resolved.model;
  const chatReadyAt = startedAt + resolved.loadMs + resolved.chatLoadMs;
  const die = onDeath ?? (() => void close());
  let requestCount = 0;
  let previousPrompt = '';
  /** Tokens left before `dieAfterTokens` strikes, over all requests. */
  let tokensToLive = resolved.dieAfterTokens ?? Infinity;
  let chatsInFlight = 0;
  let idleTimer: NodeJS.Timeout | undefined;

  /** Starts the `dieIdleMs` countdown, at the earliest when the chat route is ready. */
  function armIdleDeath(): void {
    if (resolved.dieIdleMs === null || chatsInFlight > 0 || !server.listening) return;
    clearTimeout(idleTimer);
    const loading = Math.max(0, chatReadyAt - performance.now());
    idleTimer = setTimeout(die, loading + resolved.dieIdleMs).unref();
  }

  function close(): Promise<void> {
    clearTimeout(idleTimer);
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: { message: String(error), type: 'server_error' } });
      } else {
        res.destroy();
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && path === '/health') {
      const ready = performance.now() - startedAt >= resolved.loadMs;
      sendJson(res, ready ? 200 : 503, { status: ready ? 'ok' : 'loading model' });
      return;
    }
    if (req.method === 'GET' && path === '/v1/models') {
      sendJson(res, 200, {
        object: 'list',
        data: [{ id: servedModel, object: 'model', created: 0, owned_by: 'memfit-fake' }],
      });
      return;
    }
    if (req.method === 'POST' && path === '/v1/chat/completions') {
      chatsInFlight += 1;
      clearTimeout(idleTimer);
      res.once('close', () => {
        chatsInFlight -= 1;
        armIdleDeath();
      });
      if (performance.now() < chatReadyAt) {
        sendJson(res, 503, { error: { message: 'loading model', type: 'unavailable_error' } });
        return;
      }
      let chat: ChatRequest;
      try {
        chat = parseChat(await readBody(req), resolved);
      } catch (error: unknown) {
        if (!(error instanceof BadRequest)) throw error;
        sendJson(res, 400, { error: { message: error.message, type: 'invalid_request_error' } });
        return;
      }
      requestCount += 1;
      await complete(res, chat, `chatcmpl-fake-${requestCount}`);
      return;
    }
    sendJson(res, 404, { error: { message: `no route ${req.method} ${path}`, type: 'not_found' } });
  }

  async function complete(res: ServerResponse, chat: ChatRequest, id: string): Promise<void> {
    const t0 = performance.now();
    const tokens = generateTokens(
      resolved.seed,
      chat.prompt,
      resolved.emptyAnswer ? 0 : chat.maxTokens,
      resolved.divergeAt,
      chat.logprobs ? Math.max(1, chat.topLogprobs) : 0,
    );
    const prefillMs = (chat.promptTokens / resolved.prefillRate) * 1000;
    const tokenMs = 1000 / resolved.decodeRate;
    /**
     * Token k is due at t0 + prefill + k / decodeRate, on an absolute schedule (no drift);
     * a stall moves its token and all later ones.
     */
    const dueAt = (k: number): number =>
      t0 + prefillMs + k * tokenMs + (k >= resolved.stallAtToken ? resolved.stallMs : 0);
    let closed = false;
    res.on('close', () => {
      closed = true;
    });
    const created = Math.floor(Date.now() / 1000);
    const cached = cachedPromptTokens(chat);
    previousPrompt = chat.prompt;
    const usage = {
      ...(resolved.usage === 'no-prompt' ? {} : { prompt_tokens: chat.promptTokens }),
      completion_tokens: tokens.length,
      total_tokens: chat.promptTokens + tokens.length,
      ...(cached === null ? {} : { prompt_tokens_details: { cached_tokens: cached } }),
    };
    /** What the last event (or the plain answer) carries besides usage; empty by default. */
    const closing = (firstAt: number, lastAt: number): Record<string, unknown> => {
      const timings = {
        ...(cached === null ? {} : { cache_n: cached }),
        ...engineTimings(chat.promptTokens - (cached ?? 0), tokens.length, t0, firstAt, lastAt),
      };
      return {
        ...(Object.keys(timings).length === 0 ? {} : { timings }),
        ...(resolved.truncatedPrompt ? { truncated: true } : {}),
      };
    };

    if (!chat.stream) {
      const dies = tokens.length > 0 && tokensToLive <= tokens.length;
      const generated = dies ? tokensToLive : tokens.length;
      tokensToLive -= generated;
      await sleepUntil(dueAt(Math.max(0, generated - 1)));
      if (closed) return;
      if (dies) {
        die();
        return;
      }
      const text = (part: readonly FakeToken[]): string => part.map((token) => token.text).join('');
      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: servedModel,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: text(tokens.slice(resolved.reasoningTokens)),
              ...(resolved.reasoningTokens === 0
                ? {}
                : { reasoning_content: text(tokens.slice(0, resolved.reasoningTokens)) }),
            },
            logprobs: chat.logprobs ? { content: tokens.map(logprobEntry) } : null,
            finish_reason: resolved.finishReason,
          },
        ],
        usage,
        ...closing(dueAt(0), performance.now()),
      });
      return;
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const chunk = (choices: unknown[], extra: Record<string, unknown> = {}): string =>
      `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: servedModel, choices, ...extra })}\n\n`;
    let k = 0;
    let firstAt = 0;
    let lastAt = 0;
    while (k < tokens.length) {
      await sleepUntil(dueAt(k));
      if (closed) return;
      if (tokensToLive === 0) {
        die();
        return;
      }
      lastAt = performance.now();
      if (k === 0) firstAt = lastAt;
      let batch = '';
      // Every token that is due goes out now, each as its own event.
      while (k < tokens.length && tokensToLive > 0 && dueAt(k) <= performance.now()) {
        const token = tokens[k] as FakeToken;
        const part =
          k < resolved.reasoningTokens
            ? { reasoning_content: token.text }
            : { content: token.text };
        batch += chunk([
          {
            index: 0,
            delta: k === 0 ? { role: 'assistant', ...part } : part,
            logprobs: chat.logprobs ? { content: [logprobEntry(token)] } : null,
            finish_reason: null,
          },
        ]);
        k += 1;
        tokensToLive -= 1;
      }
      if (tokensToLive === 0) {
        // The tokens sent before the death must reach the client.
        await new Promise<void>((resolve) => res.write(batch, () => resolve()));
        die();
        return;
      }
      res.write(batch);
    }
    if (resolved.emptyAnswer) {
      await sleepUntil(dueAt(0));
      if (closed) return;
      firstAt = lastAt = performance.now();
    }
    const last = closing(firstAt, lastAt);
    let tail = chunk(
      [{ index: 0, delta: {}, logprobs: null, finish_reason: resolved.finishReason }],
      chat.includeUsage ? {} : last,
    );
    if (chat.includeUsage) tail += chunk([], { usage, ...last });
    res.end(`${tail}data: [DONE]\n\n`);
  }

  function cachedPromptTokens(chat: ChatRequest): number | null {
    if (resolved.cachedTokens === null) return null;
    const cached =
      resolved.cachedTokens === 'prefix'
        ? promptTokens(sharedPrefix(chat.prompt, previousPrompt), {
            ...resolved,
            templateTokens: 0,
          })
        : resolved.cachedTokens;
    return Math.min(cached, chat.promptTokens);
  }

  /**
   * The engine's own counters, or nothing without `engineTimings`. The rates come from this
   * process's clock, so without cached tokens only the factor separates them from what a
   * client measures. As in llama.cpp, the prompt counters leave cached tokens out.
   */
  function engineTimings(
    evaluated: number,
    predicted: number,
    t0: number,
    firstAt: number,
    lastAt: number,
  ): Record<string, number> {
    const factor = resolved.engineTimings;
    if (factor === null) return {};
    const prefill = firstAt > t0 ? (evaluated / (firstAt - t0)) * 1000 : resolved.prefillRate;
    const decode =
      predicted > 1 && lastAt > firstAt
        ? ((predicted - 1) / (lastAt - firstAt)) * 1000
        : resolved.decodeRate;
    return {
      prompt_n: evaluated,
      prompt_per_second: prefill * factor,
      predicted_n: predicted,
      predicted_per_second: decode * factor,
    };
  }

  return {
    options: resolved,
    server,
    ballastBytes: ballast?.length ?? 0,
    async listen() {
      if (resolved.dieLaunchMs !== null) {
        await sleep(resolved.dieLaunchMs);
        die();
        throw new Error('FakeEngine died at launch (dieLaunchMs)');
      }
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(resolved.port, FAKE_ENGINE_HOST, () => {
          server.off('error', reject);
          armIdleDeath();
          const address = server.address();
          resolve(typeof address === 'object' && address !== null ? address.port : resolved.port);
        });
      });
    },
    close,
  };
}

function logprobEntry(token: FakeToken): Record<string, unknown> {
  return {
    token: token.text,
    logprob: token.logprob,
    bytes: [...Buffer.from(token.text, 'utf8')],
    top_logprobs: token.top.map((top) => ({ ...top, bytes: [...Buffer.from(top.token, 'utf8')] })),
  };
}

async function sleepUntil(target: number): Promise<void> {
  const wait = target - performance.now();
  if (wait > 0) await sleep(wait);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    const buffer = part as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new BadRequest('request body too large');
    parts.push(buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) =>
        typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
          ? part.text
          : '',
      )
      .join(' ');
  }
  throw new BadRequest('message content must be a string or an array of text parts');
}

function parseChat(raw: string, options: ResolvedFakeEngineOptions): ChatRequest {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new BadRequest('body is not JSON');
  }
  if (typeof body !== 'object' || body === null) throw new BadRequest('body must be an object');
  const request = body as Record<string, unknown>;
  const messages = request['messages'];
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new BadRequest('messages must be a non-empty array');
  }
  const prompt = messages
    .map((message: unknown) => {
      if (typeof message !== 'object' || message === null) {
        throw new BadRequest('each message must be an object');
      }
      return messageText((message as Record<string, unknown>)['content']);
    })
    .join('\n');
  const tokens = promptTokens(prompt, options);
  const rawMax = request['max_tokens'] ?? request['max_completion_tokens'];
  const maxTokens = rawMax === undefined || rawMax === null ? DEFAULT_MAX_TOKENS : rawMax;
  if (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 1) {
    throw new BadRequest('max_tokens must be a positive integer');
  }
  if (tokens + maxTokens > options.ctx) {
    throw new BadRequest(
      `prompt (${tokens}) + max_tokens (${maxTokens}) exceeds the context size ${options.ctx}`,
    );
  }
  const streamOptions = request['stream_options'];
  const topLogprobs = request['top_logprobs'];
  return {
    prompt,
    promptTokens: tokens,
    maxTokens,
    stream: request['stream'] === true,
    includeUsage:
      typeof streamOptions === 'object' &&
      streamOptions !== null &&
      (streamOptions as Record<string, unknown>)['include_usage'] === true,
    logprobs: request['logprobs'] === true,
    topLogprobs: typeof topLogprobs === 'number' && Number.isInteger(topLogprobs) ? topLogprobs : 0,
  };
}
