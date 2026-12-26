import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FAKE_ENGINE_BIN,
  FAKE_ENGINE_DEFAULTS,
  FAKE_ENGINE_NODE_ARGS,
  fakeEngineArgs,
  LISTENING_PREFIX,
  parseFakeEngineArgs,
  startFakeEngine,
  type FakeEngineOptions,
} from '../src/index.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const FAST = { decodeRate: 1000, prefillRate: 100_000 } as const;

async function start(options: FakeEngineOptions): Promise<string> {
  const engine = await startFakeEngine({ ...FAST, ...options });
  cleanups.push(() => engine.stop());
  return engine.url;
}

type Body = {
  model: string;
  choices: {
    delta?: { role?: string; content?: string; reasoning_content?: string };
    message?: { content: string; reasoning_content?: string };
    logprobs: unknown;
    finish_reason: string | null;
  }[];
  usage?: Record<string, unknown>;
  timings?: Record<string, number>;
  truncated?: boolean;
};

type Ask = { prompt?: string; maxTokens?: number; stream?: boolean; usage?: boolean };

function ask(url: string, options: Ask = {}): Promise<Response> {
  return fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: options.prompt ?? 'one two three' }],
      max_tokens: options.maxTokens ?? 5,
      stream: options.stream ?? false,
      ...(options.usage === false ? {} : { stream_options: { include_usage: true } }),
    }),
  });
}

async function plain(url: string, options: Ask = {}): Promise<Body> {
  const response = await ask(url, options);
  expect(response.status).toBe(200);
  return (await response.json()) as Body;
}

type Stream = { chunks: Body[]; at: number[]; done: boolean; broken: boolean };

/** Reads a streamed answer to its end, or to the point where the connection breaks. */
async function streamed(url: string, options: Ask = {}): Promise<Stream> {
  const result: Stream = { chunks: [], at: [], done: false, broken: false };
  try {
    const response = await ask(url, { ...options, stream: true });
    const decoder = new TextDecoder();
    let buffered = '';
    for await (const part of response.body as AsyncIterable<Uint8Array>) {
      const at = performance.now();
      const events = (buffered + decoder.decode(part, { stream: true })).split('\n\n');
      buffered = events.pop() ?? '';
      for (const event of events) {
        const data = event.replace(/^data: /, '');
        if (data === '[DONE]') {
          result.done = true;
          continue;
        }
        result.chunks.push(JSON.parse(data) as Body);
        result.at.push(at);
      }
    }
  } catch {
    result.broken = true;
  }
  return result;
}

const deltas = (stream: Stream, key: 'content' | 'reasoning_content'): string[] =>
  stream.chunks.flatMap((chunk) => chunk.choices[0]?.delta?.[key] ?? []);

type Exit = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

/** Runs bin.mjs; `listening` gives its URL and `exit` everything known once it is gone. */
function run(args: readonly string[]): { listening: Promise<string>; exit: Promise<Exit> } {
  const child = spawn(process.execPath, [...FAKE_ENGINE_NODE_ARGS, FAKE_ENGINE_BIN, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (data: Buffer) => (stderr += data.toString()));
  const exit = new Promise<Exit>((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  const listening = new Promise<string>((resolve) => {
    child.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
      const line = /^.*\n/.exec(stdout)?.[0] ?? '';
      if (line.startsWith(LISTENING_PREFIX)) resolve(line.slice(LISTENING_PREFIX.length).trim());
    });
  });
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exit;
  });
  return { listening, exit };
}

const child = (options: FakeEngineOptions): ReturnType<typeof run> =>
  run(fakeEngineArgs({ ...FAST, ...options }));

describe('mode flags', () => {
  it('round-trip through fakeEngineArgs and parseFakeEngineArgs', () => {
    const options = {
      reasoningTokens: 3,
      cachedTokens: 'prefix',
      engineTimings: 1.2,
      finishReason: 'stop',
      truncatedPrompt: true,
      emptyAnswer: true,
      stallMs: 20,
      stallAtToken: 4,
      dieLaunchMs: 0,
      dieAfterTokens: 7,
      dieIdleMs: 50,
      dieWith: 'SIGKILL',
      dieStderr: '- out of memory',
      chatLoadMs: 9,
      engineVersion: '9.9.9',
      servedModel: '/other.gguf',
    } as const satisfies FakeEngineOptions;
    expect(parseFakeEngineArgs(fakeEngineArgs(options))).toMatchObject(options);
    const numbers = { cachedTokens: 3000, dieWith: 137 };
    expect(parseFakeEngineArgs(fakeEngineArgs(numbers))).toMatchObject(numbers);
    expect(parseFakeEngineArgs([])).toEqual(FAKE_ENGINE_DEFAULTS);
  });

  it.each([
    ['--cached-tokens', 'some'],
    ['--cached-tokens', '1.5'],
    ['--engine-timings', '0'],
    ['--finish-reason', ''],
    ['--die-with', '256'],
    ['--die-with', 'SIGCHLD'],
    ['--engine-version', 'a b'],
    ['--stall-ms', 'x'],
  ])('reject %s "%s"', (flag, value) => {
    expect(() => parseFakeEngineArgs([flag, value])).toThrow(flag);
  });
});

describe('without a mode', () => {
  it('an answer carries no field of a mode', async () => {
    const url = await start({ model: 'm' });
    const body = await plain(url);
    expect(Object.keys(body)).toEqual(['id', 'object', 'created', 'model', 'choices', 'usage']);
    expect(Object.keys(body.choices[0]?.message ?? {})).toEqual(['role', 'content']);
    expect(body.usage).toEqual({ prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 });

    const stream = await streamed(url);
    expect(stream.done).toBe(true);
    expect(stream.chunks).toHaveLength(7);
    for (const chunk of stream.chunks) {
      expect(chunk).not.toHaveProperty('timings');
      expect(chunk).not.toHaveProperty('truncated');
    }
    expect(stream.chunks[0]?.choices[0]?.delta).toEqual({
      role: 'assistant',
      content: expect.any(String) as string,
    });
    expect(stream.chunks[5]?.choices[0]?.finish_reason).toBe('length');
    expect(stream.chunks[6]?.usage).toEqual(body.usage);
  });
});

describe('reasoning', () => {
  it('sends reasoning events before the content and counts both', async () => {
    const url = await start({ reasoningTokens: 3 });
    const stream = await streamed(url, { maxTokens: 8 });
    const kinds = stream.chunks.slice(0, 8).map((chunk) => {
      const delta = chunk.choices[0]?.delta ?? {};
      return Object.keys(delta).filter((key) => key !== 'role');
    });
    expect(kinds).toEqual([
      ...Array.from({ length: 3 }, () => ['reasoning_content']),
      ...Array.from({ length: 5 }, () => ['content']),
    ]);
    expect(stream.chunks.at(-1)?.usage).toMatchObject({ completion_tokens: 8 });

    const body = await plain(url, { maxTokens: 8 });
    expect(body.choices[0]?.message).toMatchObject({
      reasoning_content: deltas(stream, 'reasoning_content').join(''),
      content: deltas(stream, 'content').join(''),
    });
  });
});

describe('prompt cache', () => {
  it('reports a fixed number, at most the prompt', async () => {
    const url = await start({ cachedTokens: 4 });
    const long = await plain(url, { prompt: 'a b c d e f' });
    expect(long.usage).toMatchObject({ prompt_tokens_details: { cached_tokens: 4 } });
    expect(long.timings).toEqual({ cache_n: 4 });
    const short = await streamed(url, { prompt: 'a b' });
    expect(short.chunks.at(-1)).toMatchObject({
      usage: { prompt_tokens_details: { cached_tokens: 2 } },
      timings: { cache_n: 2 },
    });
  });

  it('reports the leading words shared with the prompt before', async () => {
    const url = await start({ cachedTokens: 'prefix' });
    const cached: unknown[] = [];
    for (const prompt of ['a b c d', 'a b x d', 'z b x d', 'z b x d e']) {
      cached.push((await plain(url, { prompt })).timings?.['cache_n']);
    }
    expect(cached).toEqual([0, 2, 0, 4]);
  });
});

describe('engine timings', () => {
  it('reports counts, and rates that differ from the wall clock by the factor', async () => {
    const options = { decodeRate: 200, prefillRate: 1000, cachedTokens: 10 };
    const prompt = Array.from({ length: 100 }, () => 'word').join(' ');
    const timings = async (engineTimings: number): Promise<Record<string, number>> => {
      const url = await start({ ...options, engineTimings });
      const stream = await streamed(url, { prompt, maxTokens: 21 });
      return stream.chunks.at(-1)?.timings ?? {};
    };
    // A token never leaves early, so host load only lowers the rates: a rate far above the
    // scripted one can only come from the factor.
    const honest = await timings(1);
    expect(honest).toMatchObject({ prompt_n: 90, predicted_n: 21, cache_n: 10 });
    expect(honest['prompt_per_second']).toBeLessThan(1020);
    expect(honest['predicted_per_second']).toBeGreaterThan(0);
    const skewed = await timings(1000);
    expect(skewed['prompt_per_second']).toBeGreaterThan(10_000);
    expect(skewed['predicted_per_second']).toBeGreaterThan(2000);
  });

  it('sends them with the finish event when no usage is asked for', async () => {
    const url = await start({ engineTimings: 1 });
    const stream = await streamed(url, { usage: false });
    expect(stream.chunks.at(-1)?.choices[0]?.finish_reason).toBe('length');
    expect(stream.chunks.at(-1)?.timings).toMatchObject({ prompt_n: 3, predicted_n: 5 });
  });
});

describe('answers', () => {
  it('end with the chosen finish reason', async () => {
    const url = await start({ finishReason: 'content_filter' });
    expect((await plain(url)).choices[0]?.finish_reason).toBe('content_filter');
    const stream = await streamed(url);
    expect(stream.chunks.at(-2)?.choices[0]?.finish_reason).toBe('content_filter');
  });

  it('carry the marker of a truncated prompt', async () => {
    const url = await start({ truncatedPrompt: true });
    expect((await plain(url)).truncated).toBe(true);
    expect((await streamed(url)).chunks.at(-1)?.truncated).toBe(true);
  });

  it('can have no token', async () => {
    const url = await start({ emptyAnswer: true });
    const body = await plain(url);
    expect(body.choices[0]?.message?.content).toBe('');
    expect(body.usage).toMatchObject({ completion_tokens: 0 });
    const stream = await streamed(url);
    expect(stream.done).toBe(true);
    expect(deltas(stream, 'content')).toEqual([]);
    expect(stream.chunks.at(-1)?.usage).toMatchObject({ completion_tokens: 0 });
  });
});

describe('stall', () => {
  it('pauses before the given token', async () => {
    const url = await start({ stallMs: 400, stallAtToken: 3 });
    const sent = performance.now();
    const { at, chunks } = await streamed(url, { maxTokens: 6 });
    expect(chunks).toHaveLength(8);
    // Token 3 is due 400 ms late on the server's schedule, however late the others arrive.
    expect((at[3] ?? 0) - sent).toBeGreaterThan(395);
    expect(at[3]).toBeGreaterThan(at[2] ?? Infinity);
    const before = performance.now();
    await plain(url, { maxTokens: 6 });
    expect(performance.now() - before).toBeGreaterThan(395);
  });
});

describe('death', () => {
  it('at launch: exits with the code and the stderr text, without listening', async () => {
    const { exit } = child({ dieLaunchMs: 0, dieWith: 7, dieStderr: 'no Metal device' });
    expect(await exit).toEqual({ code: 7, signal: null, stdout: '', stderr: 'no Metal device\n' });
    const killed = child({ dieLaunchMs: 0, dieWith: 'SIGTERM', dieStderr: 'killed' });
    expect(await killed.exit).toEqual({
      code: null,
      signal: 'SIGTERM',
      stdout: '',
      stderr: 'killed\n',
    });
  });

  it('after a number of tokens over all requests: by signal, with the tokens sent', async () => {
    const engine = child({ dieAfterTokens: 8, dieWith: 'SIGKILL', dieStderr: 'killed' });
    const url = await engine.listening;
    expect((await streamed(url, { maxTokens: 5 })).done).toBe(true);
    const cut = await streamed(url, { maxTokens: 5 });
    expect(cut).toMatchObject({ done: false, broken: true });
    expect(deltas(cut, 'content')).toHaveLength(3);
    expect(await engine.exit).toMatchObject({ code: null, signal: 'SIGKILL', stderr: 'killed\n' });
  });

  it('during a plain answer: the request fails', async () => {
    const engine = child({ dieAfterTokens: 0, dieWith: 'SIGTERM' });
    await expect(ask(await engine.listening)).rejects.toThrow();
    // Its own SIGTERM handler would have turned this into a clean exit.
    expect(await engine.exit).toMatchObject({ code: null, signal: 'SIGTERM' });
  });

  it('while idle: not during a request, but after it', async () => {
    const engine = child({ dieIdleMs: 1500, stallMs: 2000, dieWith: 3 });
    const url = await engine.listening;
    expect((await streamed(url)).done).toBe(true);
    expect(await engine.exit).toMatchObject({ code: 3, signal: null });
  }, 60_000);

  it('in process: drops the connection and leaves the process alone', async () => {
    const url = await start({ dieAfterTokens: 2 });
    const cut = await streamed(url);
    expect(cut).toMatchObject({ done: false, broken: true });
    expect(deltas(cut, 'content')).toHaveLength(2);
    await expect(fetch(`${url}/health`)).rejects.toThrow();
    await expect(startFakeEngine({ dieLaunchMs: 0 })).rejects.toThrow(/died at launch/);
  });
});

describe('readiness', () => {
  it('health is ready while the chat route still refuses', async () => {
    const waiting = await start({ chatLoadMs: 3_600_000 });
    expect((await fetch(`${waiting}/health`)).status).toBe(200);
    expect((await ask(waiting)).status).toBe(503);

    const url = await start({ chatLoadMs: 100 });
    await expect.poll(async () => (await ask(url)).status, { timeout: 30_000 }).toBe(200);
  }, 60_000);
});

describe('identity', () => {
  it('prints the version it is given to the version probe', async () => {
    const version = async (...args: string[]): Promise<string> => (await run(args).exit).stdout;
    expect(await version('--version')).toBe('memfit-fake-engine version 0.0.0\n');
    expect(await version('--engine-version', '9.9.9', '--version')).toBe(
      'memfit-fake-engine version 9.9.9\n',
    );
  });

  it('serves another model name than the one it was started with', async () => {
    const url = await start({ model: '/asked.gguf', servedModel: '/other.gguf' });
    const models = (await (await fetch(`${url}/v1/models`)).json()) as { data: { id: string }[] };
    expect(models.data.map((model) => model.id)).toEqual(['/other.gguf']);
    expect((await plain(url)).model).toBe('/other.gguf');
  });
});
