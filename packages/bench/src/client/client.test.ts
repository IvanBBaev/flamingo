import { afterEach, describe, expect, it } from 'vitest';
import { startFakeEngine, type FakeEngineHandle } from '@memfit/engine-fake';
import { assertLoopback, chatCompletion, getStatus, joinUrl } from './index.ts';

const handles: FakeEngineHandle[] = [];
afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.stop()));
});

async function engine(options: Parameters<typeof startFakeEngine>[0] = {}): Promise<string> {
  const handle = await startFakeEngine(options);
  handles.push(handle);
  return handle.url;
}

/** A clock that advances by 10 ms on every reading. */
function stepClock(): () => number {
  let t = 0;
  return () => (t += 10);
}

describe('client', () => {
  it('accepts loopback only', () => {
    expect(assertLoopback('http://127.0.0.1:1/v1').hostname).toBe('127.0.0.1');
    expect(assertLoopback('http://localhost:1').hostname).toBe('localhost');
    expect(assertLoopback('http://[::1]:1').hostname).toBe('[::1]');
    expect(() => assertLoopback('http://example.com/v1')).toThrow(/loopback/);
    expect(() => assertLoopback('https://127.0.0.1/v1')).toThrow(/loopback/);
  });

  it('joins base and path', () => {
    expect(joinUrl('http://127.0.0.1:1/', '/v1')).toBe('http://127.0.0.1:1/v1');
    expect(joinUrl('http://127.0.0.1:1/v1', 'chat/completions')).toBe(
      'http://127.0.0.1:1/v1/chat/completions',
    );
  });

  it('reports health status and 0 for a closed port', async () => {
    const url = await engine();
    expect(await getStatus(`${url}/health`)).toBe(200);
    expect(await getStatus('http://127.0.0.1:9/health', { timeoutMs: 500 })).toBe(0);
  });

  it('times every streamed token with its own clock', async () => {
    const url = await engine({ decodeRate: 2000, prefillRate: 100_000 });
    const result = await chatCompletion(
      `${url}/v1`,
      { prompt: 'one two three four', maxTokens: 5 },
      { now: stepClock() },
    );
    expect(result.tokenTimesMs).toEqual([10, 20, 30, 40, 50]);
    expect(result.ttftMs).toBe(10);
    expect(result.totalMs).toBe(60);
    expect(result.promptTokens).toBe(4);
    expect(result.completionTokens).toBe(5);
    expect(result.finishReason).toBe('length');
    expect(result.text.trim().split(/\s+/)).toHaveLength(5);
  });

  it('reads a plain response with logprobs', async () => {
    const url = await engine();
    const result = await chatCompletion(`${url}/v1`, {
      prompt: 'a b c',
      maxTokens: 3,
      stream: false,
      topLogprobs: 2,
    });
    expect(result.tokenTimesMs).toEqual([]);
    expect(result.completionTokens).toBe(3);
    expect(result.logprobs).toHaveLength(3);
    expect(result.logprobs?.[0]?.top).toHaveLength(2);
    expect(result.ttftMs).toBe(result.totalMs);
  });

  it('gives the same tokens for the same prompt', async () => {
    const url = await engine({ decodeRate: 5000 });
    const request = { prompt: 'same prompt', maxTokens: 8 };
    const first = await chatCompletion(`${url}/v1`, request);
    const second = await chatCompletion(`${url}/v1`, request);
    expect(second.text).toBe(first.text);
  });

  it('throws on an HTTP error', async () => {
    const url = await engine({ ctx: 16 });
    await expect(chatCompletion(`${url}/v1`, { prompt: 'a b c', maxTokens: 64 })).rejects.toThrow(
      /HTTP 400/,
    );
  });
});
