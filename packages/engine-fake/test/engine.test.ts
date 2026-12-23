import { spawn } from 'node:child_process';
import { availableParallelism, loadavg } from 'node:os';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createFakeEngine,
  fakeEngineArgs,
  generateTokens,
  parseFakeEngineArgs,
  promptTokens,
  startFakeEngine,
  type FakeEngineHandle,
} from '../src/index.ts';

const handles: FakeEngineHandle[] = [];
afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.stop()));
});

async function start(...args: Parameters<typeof startFakeEngine>): Promise<FakeEngineHandle> {
  const handle = await startFakeEngine(...args);
  handles.push(handle);
  return handle;
}

const words = (n: number): string => Array.from({ length: n }, () => 'word').join(' ');

async function chat(url: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Reads an SSE response and stamps each event with its arrival time. */
async function readEvents(response: Response): Promise<{ data: string; at: number }[]> {
  const events: { data: string; at: number }[] = [];
  const decoder = new TextDecoder();
  let buffered = '';
  for await (const part of response.body as AsyncIterable<Uint8Array>) {
    const at = performance.now();
    buffered += decoder.decode(part, { stream: true });
    let cut = buffered.indexOf('\n\n');
    while (cut >= 0) {
      const event = buffered.slice(0, cut);
      buffered = buffered.slice(cut + 2);
      if (event.startsWith('data: ')) events.push({ data: event.slice(6), at });
      cut = buffered.indexOf('\n\n');
    }
  }
  return events;
}

describe('tokens', () => {
  it('are deterministic per seed and prompt', () => {
    expect(generateTokens(7, 'hello', 20, null)).toEqual(generateTokens(7, 'hello', 20, null));
    expect(generateTokens(7, 'hello', 20, null)).not.toEqual(generateTokens(8, 'hello', 20, null));
  });

  it('diverge exactly from divergeAt on', () => {
    const base = generateTokens(3, 'p', 40, null).map((token) => token.text);
    const diverged = generateTokens(3, 'p', 40, 10).map((token) => token.text);
    expect(diverged.slice(0, 10)).toEqual(base.slice(0, 10));
    for (let k = 10; k < 40; k += 1) expect(diverged[k]).not.toBe(base[k]);
  });
});

describe('prompt tokenizer', () => {
  const words1 = { tokenizer: 'words', tokensPerWord: 1, templateTokens: 0 } as const;

  it('counts words, scales them and adds the template tokens', () => {
    expect(promptTokens(words(100), words1)).toBe(100);
    expect(promptTokens(words(100), { ...words1, tokensPerWord: 1.3, templateTokens: 21 })).toBe(
      151,
    );
  });

  it('irregular: 1.25 tokens per word up to word 2048, 1.75 after it', () => {
    const irregular = { ...words1, tokenizer: 'irregular' } as const;
    expect(promptTokens(words(8), irregular)).toBe(10);
    expect(promptTokens(words(2048), irregular)).toBe(2560);
    expect(promptTokens(words(2052), irregular)).toBe(2560 + 5 + 2);
    // Two short prompts predict 1.25; at 6000 words the count is far above that line.
    expect(promptTokens(words(6000), irregular)).toBe(6000 + 1500 + 1976);
  });
});

describe('flags', () => {
  it('round-trip through fakeEngineArgs and parseFakeEngineArgs', () => {
    const args = fakeEngineArgs({ port: 9, decodeRate: 12.5, divergeAt: 4, model: '/m.gguf' });
    expect(parseFakeEngineArgs(args)).toMatchObject({
      port: 9,
      decodeRate: 12.5,
      divergeAt: 4,
      model: '/m.gguf',
    });
  });

  it('rejects unknown flags and bad values', () => {
    expect(() => parseFakeEngineArgs(['--nope', '1'])).toThrow();
    expect(() => parseFakeEngineArgs(['--decode-rate', '0'])).toThrow(/decode-rate/);
    expect(() => parseFakeEngineArgs(['--tokenizer', 'bpe'])).toThrow(/tokenizer/);
    expect(() => parseFakeEngineArgs(['--usage', 'none'])).toThrow(/usage/);
    expect(() => parseFakeEngineArgs(['--template-tokens', '1.5'])).toThrow(/template-tokens/);
  });

  it('round-trip the tokenizer and usage options', () => {
    const options = {
      tokensPerWord: 1.3,
      templateTokens: 21,
      tokenizer: 'irregular',
      usage: 'no-prompt',
    } as const;
    expect(parseFakeEngineArgs(fakeEngineArgs(options))).toMatchObject(options);
    expect(parseFakeEngineArgs([])).toMatchObject({
      tokensPerWord: 1,
      templateTokens: 0,
      tokenizer: 'words',
      usage: 'full',
    });
  });
});

describe('FakeEngine in process', () => {
  it('answers health, models and a plain completion with usage and logprobs', async () => {
    const engine = await start({ decodeRate: 1000, prefillRate: 100_000, model: 'm.gguf' });
    expect((await fetch(`${engine.url}/health`)).status).toBe(200);
    const models = (await (await fetch(`${engine.url}/v1/models`)).json()) as {
      data: { id: string }[];
    };
    expect(models.data[0]?.id).toBe('m.gguf');

    const response = await chat(engine.url, {
      messages: [{ role: 'user', content: words(30) }],
      max_tokens: 5,
      logprobs: true,
      top_logprobs: 2,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      choices: { message: { content: string }; logprobs: { content: { top_logprobs: [] }[] } }[];
      usage: { prompt_tokens: number; completion_tokens: number };
    };
    expect(body.usage).toMatchObject({ prompt_tokens: 30, completion_tokens: 5 });
    expect(body.choices[0]?.logprobs.content).toHaveLength(5);
    expect(body.choices[0]?.logprobs.content[0]?.top_logprobs).toHaveLength(2);
  });

  it('reports template and scaled prompt tokens, or hides them with usage no-prompt', async () => {
    const scaled = await start({ tokensPerWord: 1.3, templateTokens: 21, prefillRate: 100_000 });
    const one = (await (
      await chat(scaled.url, { messages: [{ role: 'user', content: words(100) }], max_tokens: 1 })
    ).json()) as { usage: Record<string, number> };
    expect(one.usage).toMatchObject({ prompt_tokens: 151, completion_tokens: 1 });

    const hidden = await start({ usage: 'no-prompt', prefillRate: 100_000 });
    const two = (await (
      await chat(hidden.url, { messages: [{ role: 'user', content: words(10) }], max_tokens: 2 })
    ).json()) as { usage: Record<string, number> };
    expect(two.usage).not.toHaveProperty('prompt_tokens');
    expect(two.usage).toMatchObject({ completion_tokens: 2 });
  });

  it('rejects a request beyond the context size with 400', async () => {
    const engine = await start({ ctx: 50 });
    const response = await chat(engine.url, {
      messages: [{ role: 'user', content: words(45) }],
      max_tokens: 10,
    });
    expect(response.status).toBe(400);
  });

  // Timing assertion: a loaded host (other builds, other sessions) can delay a single run, so
  // it gets two retries; a real rate bug still fails all three attempts.
  it(
    'streams one SSE event per token at the configured prefill and decode rates',
    { retry: 2 },
    async () => {
      const engine = await start({ decodeRate: 200, prefillRate: 10_000 });
      const sent = performance.now();
      const response = await chat(engine.url, {
        messages: [{ role: 'user', content: words(2000) }],
        max_tokens: 41,
        stream: true,
        stream_options: { include_usage: true },
      });
      const events = await readEvents(response);
      expect(events.at(-1)?.data).toBe('[DONE]');
      const chunks = events.slice(0, -1).map((event) => ({
        ...event,
        json: JSON.parse(event.data) as {
          choices: { delta: { content?: string } }[];
          usage?: { completion_tokens: number };
        },
      }));
      const tokens = chunks.filter((chunk) => chunk.json.choices[0]?.delta.content !== undefined);
      expect(tokens).toHaveLength(41);
      expect(chunks.at(-1)?.json.usage?.completion_tokens).toBe(41);
      const ttft = (tokens[0]?.at ?? 0) - sent;
      // 2000 / 10 000 tok/s = 200 ms. A timer never fires early, so the lower bound always
      // holds. The upper bound and the decode rate need a quiet host: with more runnable work
      // than cores the scheduler sets them, and only a gross error is caught.
      const loaded = (loadavg()[0] ?? 0) > availableParallelism();
      expect(ttft).toBeGreaterThan(190);
      expect(ttft).toBeLessThan(loaded ? 600 : 260);
      const decode = 40 / (((tokens.at(-1)?.at ?? 0) - (tokens[0]?.at ?? 0)) / 1000);
      if (loaded) {
        expect(decode).toBeGreaterThan(200 / 3);
        expect(decode).toBeLessThan(200 * 3);
      } else {
        expect(Math.abs(decode - 200) / 200).toBeLessThan(0.05);
      }
    },
  );

  it('allocates and touches the --rss-mib ballast', async () => {
    const engine = createFakeEngine({ rssMib: 4 });
    expect(engine.ballastBytes).toBe(4 * 1024 * 1024);
    await engine.close();
  });
});

describe('FakeEngine as a child process', () => {
  it('runs bin.mjs, turns healthy after the load time and stops on SIGTERM', async () => {
    // The first request must arrive while the child is still loading. With more runnable
    // work than cores that request can be late by seconds, so the load time is longer there
    // and the healthy state is awaited instead of expected at a fixed moment.
    const loaded = (loadavg()[0] ?? 0) > availableParallelism();
    const loadMs = loaded ? 5000 : 300;
    const engine = await start({ loadMs }, { spawn });
    expect(engine.pid).not.toBe(process.pid);
    expect(engine.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const health = async (): Promise<number> => (await fetch(`${engine.url}/health`)).status;
    expect(await health()).toBe(503);
    await new Promise((resolve) => setTimeout(resolve, loadMs + 50));
    if (loaded) await expect.poll(health, { timeout: 30_000, interval: 100 }).toBe(200);
    else expect(await health()).toBe(200);
    await engine.stop();
    expect(() => process.kill(engine.pid, 0)).toThrow();
  }, 60_000);

  it('fails fast on a bad flag', async () => {
    await expect(startFakeEngine({ decodeRate: -1 }, { spawn })).rejects.toThrow(/exited/);
  });
});
