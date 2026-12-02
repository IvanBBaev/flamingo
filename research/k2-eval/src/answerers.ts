// Where an arm's answers come from: a loopback endpoint (the real run) or the task set's own
// reference / broken solutions (dry runs of the harness and its tests; no model involved).
import { readFile } from 'node:fs/promises';
import { renderMessages, renderTools, type TaskSpec } from '../tasks/index.ts';
import type { Generation } from './arms.ts';
import { assertLoopback, chatCompletion, type ModelReply, type RawToolCall } from './client.ts';

/** Produces the model's reply to one task. */
export type Answerer = (task: TaskSpec, signal?: AbortSignal) => Promise<ModelReply>;

export type EndpointOptions = {
  /** OpenAI-compatible API base on loopback, e.g. `http://127.0.0.1:8080/v1`. */
  readonly baseUrl: string;
  /** Sent as `model`. */
  readonly model: string;
  readonly generation: Generation;
  readonly timeoutMs?: number;
};

/**
 * Asks the endpoint: the task's messages, its tools for tool-call tasks, temperature 0,
 * non-streaming, so the measured wall-clock is the whole answer.
 */
export function endpointAnswerer(options: EndpointOptions): Answerer {
  assertLoopback(options.baseUrl);
  return (task, signal) =>
    chatCompletion(
      options.baseUrl,
      {
        model: options.model,
        messages: renderMessages(task),
        tools: renderTools(task),
        generation: options.generation,
      },
      { signal, timeoutMs: options.timeoutMs },
    );
}

/** A tiny request that is not scored: loads weights and warms caches before the first task. */
export async function warmUp(options: EndpointOptions, signal?: AbortSignal): Promise<void> {
  await chatCompletion(
    options.baseUrl,
    {
      model: options.model,
      messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
      tools: [],
      generation: { ...options.generation, maxTokens: 1 },
    },
    { signal, timeoutMs: options.timeoutMs },
  );
}

/** Which shipped solution a scripted arm answers with. */
export type Solution = 'reference' | 'broken';

/**
 * Answers every task with one of its shipped solutions, shaped like a model reply: module
 * tasks as a fenced ```ts block (so `extractCode` is exercised), tool-call tasks as
 * OpenAI-style `tool_calls` with JSON-string arguments (so `toToolCalls` is exercised).
 */
export function solutionAnswerer(pick: (task: TaskSpec) => Solution): Answerer {
  return async (task) => {
    const file = pick(task) === 'reference' ? task.reference : task.broken;
    const text = await readFile(file, 'utf8');
    if (task.kind === 'tool-call') {
      const calls = JSON.parse(text) as { name: string; arguments: unknown }[];
      const toolCalls: RawToolCall[] = calls.map((call) => ({
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      }));
      return {
        content: '',
        toolCalls,
        finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
        promptTokens: null,
        completionTokens: null,
      };
    }
    return {
      content: `Here is the module.\n\n\`\`\`ts\n${text}\`\`\`\n`,
      toolCalls: [],
      finishReason: 'stop',
      promptTokens: null,
      completionTokens: null,
    };
  };
}
