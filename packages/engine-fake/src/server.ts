import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  resolveOptions,
  type FakeEngineOptions,
  type ResolvedFakeEngineOptions,
} from './options.ts';
import { generateTokens, promptTokens, type FakeToken } from './tokens.ts';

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

/** Creates (but does not start) a FakeEngine HTTP server. */
export function createFakeEngine(options: FakeEngineOptions = {}): FakeEngine {
  const resolved = resolveOptions(options);
  const startedAt = performance.now();
  // Allocated and touched so the process footprint grows for real (--rss-mib).
  const ballast = resolved.rssMib > 0 ? Buffer.alloc(resolved.rssMib * 1024 * 1024, 1) : null;
  let requestCount = 0;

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
        data: [{ id: resolved.model, object: 'model', created: 0, owned_by: 'memfit-fake' }],
      });
      return;
    }
    if (req.method === 'POST' && path === '/v1/chat/completions') {
      if (performance.now() - startedAt < resolved.loadMs) {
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
      chat.maxTokens,
      resolved.divergeAt,
      chat.logprobs ? Math.max(1, chat.topLogprobs) : 0,
    );
    const prefillMs = (chat.promptTokens / resolved.prefillRate) * 1000;
    const tokenMs = 1000 / resolved.decodeRate;
    /** Token k is due at t0 + prefill + k / decodeRate, on an absolute schedule (no drift). */
    const dueAt = (k: number): number => t0 + prefillMs + k * tokenMs;
    let closed = false;
    res.on('close', () => {
      closed = true;
    });
    const created = Math.floor(Date.now() / 1000);
    const usage = {
      ...(resolved.usage === 'no-prompt' ? {} : { prompt_tokens: chat.promptTokens }),
      completion_tokens: tokens.length,
      total_tokens: chat.promptTokens + tokens.length,
    };

    if (!chat.stream) {
      await sleepUntil(dueAt(Math.max(0, tokens.length - 1)));
      if (closed) return;
      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: resolved.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: tokens.map((token) => token.text).join('') },
            logprobs: chat.logprobs ? { content: tokens.map(logprobEntry) } : null,
            finish_reason: 'length',
          },
        ],
        usage,
      });
      return;
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const chunk = (choices: unknown[], extra: Record<string, unknown> = {}): string =>
      `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: resolved.model, choices, ...extra })}\n\n`;
    let k = 0;
    while (k < tokens.length) {
      await sleepUntil(dueAt(k));
      if (closed) return;
      let batch = '';
      // Every token that is due goes out now, each as its own event.
      while (k < tokens.length && dueAt(k) <= performance.now()) {
        const token = tokens[k] as FakeToken;
        batch += chunk([
          {
            index: 0,
            delta: k === 0 ? { role: 'assistant', content: token.text } : { content: token.text },
            logprobs: chat.logprobs ? { content: [logprobEntry(token)] } : null,
            finish_reason: null,
          },
        ]);
        k += 1;
      }
      res.write(batch);
    }
    let tail = chunk([{ index: 0, delta: {}, logprobs: null, finish_reason: 'length' }]);
    if (chat.includeUsage) tail += chunk([], { usage });
    res.end(`${tail}data: [DONE]\n\n`);
  }

  return {
    options: resolved,
    server,
    ballastBytes: ballast?.length ?? 0,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(resolved.port, FAKE_ENGINE_HOST, () => {
          server.off('error', reject);
          const address = server.address();
          resolve(typeof address === 'object' && address !== null ? address.port : resolved.port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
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
