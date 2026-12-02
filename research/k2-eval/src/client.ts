// Minimal OpenAI-compatible chat client for the K2 arms. Loopback only (overview §3 rule 3):
// the harness talks to an engine the caller started on this machine, never to the network.
import { z } from 'zod';
import type { ChatMessage, OpenAiTool } from '../tasks/index.ts';
import type { Generation } from './arms.ts';

/** A tool call as the engine returns it (`arguments` is a JSON string). */
export type RawToolCall = {
  readonly function: { readonly name: string; readonly arguments: string };
};

/** What the harness keeps of one model reply. */
export type ModelReply = {
  /** The assistant text; `''` when the reply has none (e.g. only tool calls). */
  readonly content: string;
  /** `[]` when the reply made no tool call. */
  readonly toolCalls: readonly RawToolCall[];
  readonly finishReason: string | null;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Throws unless `url` is plain HTTP on a loopback host; returns the parsed URL. */
export function assertLoopback(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`k2-eval: not a URL: ${url}`);
  }
  if (parsed.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`k2-eval talks to loopback engines only, not ${parsed.origin}`);
  }
  return parsed;
}

/** `<apiBase>/chat/completions`; `apiBase` includes the API prefix, e.g. `http://127.0.0.1:8080/v1`. */
export function chatUrl(apiBase: string): string {
  return `${apiBase.replace(/\/+$/, '')}/chat/completions`;
}

export type ChatRequest = {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  /** Sent only when non-empty. */
  readonly tools: readonly OpenAiTool[];
  readonly generation: Generation;
};

/** The JSON body of a non-streaming chat completion request. */
export function chatBody(request: ChatRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    temperature: request.generation.temperature,
    max_tokens: request.generation.maxTokens,
    stream: false,
  };
  if (request.generation.seed !== null) body['seed'] = request.generation.seed;
  if (request.tools.length > 0) {
    body['tools'] = request.tools;
    body['tool_choice'] = 'auto';
  }
  return body;
}

const Count = z.number().int().nonnegative().nullish();

const ResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                function: z.object({
                  name: z.string(),
                  // OpenAI sends a JSON string; tolerate engines that send the object itself.
                  arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).nullish(),
                }),
              }),
            )
            .nullish(),
        }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: Count, completion_tokens: Count }).nullish(),
});

/** Parses a chat completion response body; throws if it has no usable first choice. */
export function parseChatResponse(json: unknown): ModelReply {
  const parsed = ResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`chat completion: unexpected response shape: ${parsed.error.message}`);
  }
  const choice = parsed.data.choices[0];
  if (choice === undefined) throw new Error('chat completion: no choices');
  const toolCalls = (choice.message.tool_calls ?? []).map((call) => {
    const args = call.function.arguments;
    return {
      function: {
        name: call.function.name,
        arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
      },
    };
  });
  return {
    content: choice.message.content ?? '',
    toolCalls,
    finishReason: choice.finish_reason ?? null,
    promptTokens: parsed.data.usage?.prompt_tokens ?? null,
    completionTokens: parsed.data.usage?.completion_tokens ?? null,
  };
}

export type ClientOptions = {
  readonly signal?: AbortSignal;
  /** Per-request limit; the paged arm is slow, so the default is generous. */
  readonly timeoutMs?: number;
};

export const DEFAULT_REQUEST_TIMEOUT_MS = 30 * 60 * 1000;

/** One non-streaming chat completion against a loopback endpoint. */
export async function chatCompletion(
  apiBase: string,
  request: ChatRequest,
  options: ClientOptions = {},
): Promise<ModelReply> {
  const url = chatUrl(apiBase);
  assertLoopback(url);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  const signal =
    options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(chatBody(request)),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`chat completion failed: HTTP ${response.status} ${text.slice(0, 300)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`chat completion: body is not JSON: ${text.slice(0, 300)}`);
  }
  return parseChatResponse(json);
}
