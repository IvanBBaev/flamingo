import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatCompletion } from './index.ts';
import { runWorkload, WORKLOADS } from '../workloads/index.ts';

const apiBase = 'http://127.0.0.1/v1';
const content = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n';
const finish = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n';
const usage = 'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2}}\n\n';
const done = 'data: [DONE]\n\n';

function reply(...chunks: string[]) {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
            controller.close();
          },
        }),
      ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('stream evidence', () => {
  it.each([
    [content + content, /before .*DONE/],
    [content + finish + usage, /before .*DONE/],
    [content + done, /finish reason/],
    [content + finish.replace('stop', 'content_filter') + done, /finish reason/],
    [finish + done, /no streamed content/],
    [content + finish + content + done, /after finish/],
    [content + 'data: {"error":{}}\n\n' + finish + done, /stream error/],
  ] as const)('rejects invalid stream %#', async (stream, expected) => {
    reply(stream);
    await expect(chatCompletion(apiBase, { prompt: 'test', maxTokens: 2 })).rejects.toThrow(
      expected,
    );
  });

  it('preserves reported load and prefill durations independently of TTFT', async () => {
    reply(content + finish + 'data: {"timings":{"load_ms":38,"prompt_ms":9.5}}\n\n' + usage + done);
    const result = await chatCompletion(apiBase, { prompt: 'test', maxTokens: 2 });
    expect(result).toMatchObject({ loadMs: 38, prefillMs: 9.5 });
  });

  it('handles CRLF split across chunks and a trailing usage event', async () => {
    reply(...(content + content + finish + usage + done).replaceAll('\n', '\r\n'));
    const result = await chatCompletion(apiBase, { prompt: 'test', maxTokens: 2 });
    expect(result).toMatchObject({
      text: 'hihi',
      promptTokens: 12,
      completionTokens: 2,
      finishReason: 'stop',
    });
  });

  it('keeps usage unknown for parity and refuses to score the same response', async () => {
    reply(content + content + finish + done);
    expect(
      (await chatCompletion(apiBase, { prompt: 'test', maxTokens: 2 })).completionTokens,
    ).toBeNull();
    await expect(
      runWorkload({ ...WORKLOADS['decode-8k'], maxTokens: 2 }, { apiBase, reps: 1, cache: 'cold' }),
    ).rejects.toThrow(/no usage/);
  });
});
