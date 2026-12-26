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
    [finish + done, /no generated token/],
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

  it('reads cached tokens from usage or timings, and the counters of the engine', async () => {
    const ask = async (timings: object, details?: object) => {
      const counts = { prompt_tokens: 12, completion_tokens: 2, prompt_tokens_details: details };
      const last = { choices: [], usage: counts, timings };
      reply(content + finish + `data: ${JSON.stringify(last)}\n\n` + done);
      return chatCompletion(apiBase, { prompt: 'test', maxTokens: 2 });
    };
    const none = {
      promptN: null,
      predictedN: null,
      promptPerSecond: null,
      predictedPerSecond: null,
    };
    expect(await ask({})).toMatchObject({ cachedTokens: null, engine: none });
    expect(await ask({}, { cached_tokens: 0 })).toMatchObject({ cachedTokens: 0 });
    expect(await ask({ cache_n: 7 })).toMatchObject({ cachedTokens: 7 });
    expect(await ask({ cache_n: 7 }, { cached_tokens: 5 })).toMatchObject({ cachedTokens: 7 });
    expect(await ask({ cache_n: -1, prompt_n: 1.5, prompt_per_second: 'x' })).toMatchObject({
      cachedTokens: null,
      engine: none,
    });
    expect(
      await ask({ prompt_n: 5, predicted_n: 2, prompt_per_second: 9.5, predicted_per_second: 4 }),
    ).toMatchObject({
      engine: { promptN: 5, predictedN: 2, promptPerSecond: 9.5, predictedPerSecond: 4 },
    });
  });

  const delta = (fields: object): string =>
    `data: ${JSON.stringify({ choices: [{ delta: fields }] })}\n\n`;
  /** 0 at the request start, then one more per reading: one reading per timed event. */
  const stepClock = (): (() => number) => {
    let t = -1;
    return () => (t += 1);
  };

  it.each(['reasoning_content', 'reasoning'])('times %s events, keeps content', async (key) => {
    reply(
      delta({ role: 'assistant', content: '' }) +
        delta({ [key]: 'a' }) +
        delta({ [key]: 'b', content: null }) +
        delta({ content: 'hi' }) +
        delta({ content: 'ho' }) +
        finish +
        done,
    );
    const result = await chatCompletion(
      apiBase,
      { prompt: 't', maxTokens: 4 },
      { now: stepClock() },
    );
    expect(result).toMatchObject({
      ttftMs: 1,
      firstAnswerMs: 3,
      tokenTimesMs: [1, 2, 3, 4],
      reasoningEvents: 2,
      text: 'hiho',
      pieces: ['hi', 'ho'],
      truncated: false,
    });
  });

  it('times an event once, whichever fields it carries', async () => {
    reply(
      delta({ reasoning: 'a', reasoning_content: 'a' }) +
        delta({ reasoning: 'b', content: 'hi' }) +
        finish +
        done,
    );
    const result = await chatCompletion(
      apiBase,
      { prompt: 't', maxTokens: 2 },
      { now: stepClock() },
    );
    expect(result).toMatchObject({ firstAnswerMs: 2, tokenTimesMs: [1, 2], reasoningEvents: 2 });
    expect(result.text).toBe('hi');
  });

  it('accepts an answer that ends during the reasoning', async () => {
    reply(delta({ reasoning_content: 'a' }) + finish + done);
    const result = await chatCompletion(
      apiBase,
      { prompt: 't', maxTokens: 1 },
      { now: stepClock() },
    );
    expect(result).toMatchObject({ ttftMs: 1, firstAnswerMs: null, reasoningEvents: 1, text: '' });
  });

  it('reads the truncation mark of any event', async () => {
    reply(content + 'data: {"choices":[],"truncated":true}\n\n' + finish + done);
    const result = await chatCompletion(apiBase, { prompt: 't', maxTokens: 1 });
    expect(result.truncated).toBe(true);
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
