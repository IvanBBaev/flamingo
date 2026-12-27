import { createServer, request, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { availableParallelism, loadavg } from 'node:os';
import { createFakeEngine } from '@memfit/engine-fake';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  AUTH,
  call,
  chat,
  codeOf,
  gatewayTo,
  gatewayToFake,
  gatewayToHandler,
  onPort,
  TOKEN,
  type Reply,
} from './helpers.ts';

describe('proxy', () => {
  it('passes a chat completion through a UNIX socket', async () => {
    const { gateway } = await gatewayToFake();
    const reply = await call(gateway.port, chat('hello'));
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toMatchObject({
      usage: { completion_tokens: 4 },
    });
  });

  it('passes a stream on token by token', async () => {
    // 20 tokens per second: the last token is due about 350 ms after the first.
    const { gateway } = await gatewayToFake({}, { decodeRate: 20 });
    const { headers, method, path, body } = chat('hello', {
      stream: true,
      max_tokens: 8,
    });
    const arrivals: number[] = [];
    let text = '';
    await new Promise<void>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: gateway.port, headers, method, path },
        (res) => {
          expect(res.headers['content-type']).toBe('text/event-stream');
          res.on('data', (data: Buffer) => {
            arrivals.push(performance.now());
            text += data.toString();
          });
          res.on('end', resolve);
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(body);
    });
    expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
    expect((arrivals.at(-1) ?? 0) - (arrivals[0] ?? 0)).toBeGreaterThan(150);
  });

  it('sends the per-run key to a loopback engine and never the gateway token', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const port = await onPort(
      createServer((req, res) => {
        seen.push(req.headers);
        res.end('ok');
      }),
    );
    const gateway = await gatewayTo({
      kind: 'tcp',
      port,
      apiKey: 'per-run-key',
    });
    await call(gateway.port, {
      headers: {
        ...AUTH,
        cookie: 'a=b',
        referer: 'http://localhost/',
        'x-api-key': TOKEN,
        'x-hop': '1',
        connection: 'x-hop',
        accept: 'application/json',
      },
    });
    expect(seen).toEqual([
      {
        accept: 'application/json',
        authorization: 'Bearer per-run-key',
        connection: 'close',
        host: 'localhost',
      },
    ]);
  });

  it('sends no token at all to an engine on a UNIX socket', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const gateway = await gatewayToHandler((req, res) => {
      seen.push(req.headers);
      res.end('ok');
    });
    await call(gateway.port, { headers: AUTH });
    expect(seen).toEqual([{ connection: 'close', host: 'localhost' }]);
  });

  it('asks a client that waits for permission to send the body', async () => {
    const { gateway } = await gatewayToFake();
    const { headers, method, path, body } = chat('hello');
    const status = await new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: gateway.port,
          method,
          path,
          headers: { ...headers, expect: '100-continue' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.on('continue', () => req.end(body));
      req.flushHeaders();
    });
    expect(status).toBe(200);
  });

  it('keeps the body and its framing', async () => {
    const seen: { length: unknown; encoding: unknown; body: string }[] = [];
    const gateway = await gatewayToHandler((req, res) => {
      let body = '';
      req.on('data', (data: Buffer) => {
        body += data.toString();
      });
      req.on('end', () => {
        const { 'content-length': length, 'transfer-encoding': encoding } = req.headers;
        seen.push({ length, encoding, body });
        res.writeHead(201).end();
      });
    });
    const variants = [
      { 'content-length': 5 },
      { 'content-length': 5, connection: 'content-length' },
      { 'content-length': 5, expect: '100-continue' },
      { 'transfer-encoding': 'chunked' },
    ];
    for (const method of ['POST', 'DELETE']) {
      for (const framing of variants) {
        const reply = await call(gateway.port, {
          method,
          headers: { ...AUTH, 'content-type': 'application/json', ...framing },
          body: 'hello',
        });
        expect(reply.status).toBe(201);
      }
    }
    const sized = { length: '5', encoding: undefined, body: 'hello' };
    const chunked = { length: undefined, encoding: 'chunked', body: 'hello' };
    const expected = [sized, sized, sized, chunked];
    expect(seen).toEqual([...expected, ...expected]);
  });

  it('stops the engine when the client leaves', async () => {
    let closed = false;
    const gateway = await gatewayToHandler((_req, res) => {
      res.on('close', () => {
        closed = true;
      });
      res.write('first');
    });
    await new Promise<void>((resolve) => {
      const req = request(
        { host: '127.0.0.1', port: gateway.port, path: '/v1/models', headers: AUTH },
        (res) => {
          res.on('error', () => {});
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        },
      );
      req.on('error', () => {});
      req.end();
    });
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('stops the engine when the client leaves during the prefill', async () => {
    let started = false;
    let closed = false;
    const gateway = await gatewayToHandler((_req, res) => {
      started = true;
      res.on('close', () => {
        closed = true;
      });
    });
    const req = request({
      host: '127.0.0.1',
      port: gateway.port,
      path: '/v1/models',
      headers: AUTH,
    });
    req.on('error', () => {});
    req.end();
    await vi.waitFor(() => expect(started).toBe(true));
    req.destroy();
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('cuts the client off when the engine dies in the middle of a stream', async () => {
    const gateway = await gatewayToHandler((_req, res) => {
      res.write('first', () => res.destroy());
    });
    await expect(call(gateway.port, { headers: AUTH })).rejects.toMatchObject({
      code: 'ECONNRESET',
    });
  });

  it('answers 502 when the engine closes without an answer, and works again after it', async () => {
    let fail = true;
    const gateway = await gatewayToHandler((req, res) => {
      if (fail) req.socket.destroy();
      else res.end('ok');
    });
    expect((await call(gateway.port, { headers: AUTH })).status).toBe(502);
    fail = false;
    expect((await call(gateway.port, { headers: AUTH })).body).toBe('ok');
  });

  it('closes with a stream open, more than once', async () => {
    const engine = createFakeEngine({ decodeRate: 1 });
    const gateway = await gatewayToHandler(
      (req, res) => void engine.server.emit('request', req, res),
    );
    const open = call(gateway.port, chat('hello', { stream: true }));
    const cut = expect(open).rejects.toMatchObject({ code: 'ECONNRESET' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await Promise.all([gateway.close(), gateway.close()]);
    await cut;
    await expect(call(gateway.port, { headers: AUTH })).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    });
  });
});

describe('silent engine', () => {
  const MINUTE = 60_000;

  /** An engine the test speaks for. Only the timers are faked; the sockets are real. */
  async function silentEngine() {
    let resolve = (_res: ServerResponse): void => {};
    const asked = new Promise<ServerResponse>((done) => {
      resolve = done;
    });
    let closed = false;
    const gateway = await gatewayToHandler((req, res) => {
      req.resume();
      res.on('close', () => {
        closed = true;
      });
      resolve(res);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    return { gateway, asked, closed: () => closed };
  }

  const loaded = (): boolean => (loadavg()[0] ?? 0) > availableParallelism();

  /**
   * Lets real socket traffic happen; `setImmediate` is not faked. The bound is real time: 5 s,
   * and 50 s on a host whose load is above its core count, where 32 MiB through two loopback
   * sockets can take longer than 5 s.
   */
  async function until(condition: () => boolean): Promise<void> {
    const seconds = loaded() ? 50 : 5;
    const end = performance.now() + seconds * 1000;
    while (!condition()) {
      if (performance.now() > end) {
        throw new Error(`the condition was not met in ${seconds} s`);
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  it('gets 504 after 15 minutes without a byte, and its connection is closed', async () => {
    const { gateway, asked, closed } = await silentEngine();
    let reply: Reply | undefined;
    const pending = call(gateway.port, chat('hello')).then((value) => (reply = value));
    await asked;
    vi.advanceTimersByTime(15 * MINUTE - 1);
    await new Promise((resolve) => setImmediate(resolve));
    expect([reply, closed()]).toEqual([undefined, false]);
    vi.advanceTimersByTime(1);
    const answer = await pending;
    expect(answer.status).toBe(504);
    expect(codeOf(answer)).toBe('engine_timeout');
    await until(closed);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is not assumed while a stream keeps sending; a stream that stops is cut', async () => {
    const { gateway, asked, closed } = await silentEngine();
    let text = '';
    let error: unknown;
    const { headers, method, path, body } = chat('hello', { stream: true });
    const req = request({ host: '127.0.0.1', port: gateway.port, headers, method, path }, (res) => {
      res.on('data', (data: Buffer) => {
        text += data.toString();
      });
      res.on('error', (reason) => {
        error = reason;
      });
    });
    req.end(body);
    const engine = await asked;
    for (let sent = 1; sent <= 4; sent += 1) {
      vi.advanceTimersByTime(14 * MINUTE);
      engine.write('x');
      await until(() => text.length === sent);
    }
    expect([closed(), error]).toEqual([false, undefined]);
    vi.advanceTimersByTime(15 * MINUTE);
    await until(() => error !== undefined && closed());
    expect(error).toMatchObject({ code: 'ECONNRESET' });
  });

  it('is not blamed for a client that does not read', async () => {
    const { gateway, asked, closed } = await silentEngine();
    const size = 32 * 1024 * 1024;
    let received = 0;
    let ended = false;
    let answered = false;
    let start = (): void => {};
    const req = request(
      { host: '127.0.0.1', port: gateway.port, headers: AUTH, path: '/v1/models' },
      (res) => {
        answered = true;
        start = () => {
          res.on('data', (data: Buffer) => {
            received += data.length;
          });
          res.on('end', () => {
            ended = true;
          });
        };
      },
    );
    req.end();
    const engine = await asked;
    engine.end(Buffer.alloc(size, 'x'));
    // The gateway keeps the connection only while its answer to the client waits for room.
    // So the answer must be on its way before the idle time passes: first its head reaches
    // the client, then real time for the buffers on the way to fill up.
    await until(() => answered);
    const filled = performance.now() + (loaded() ? 5000 : 200);
    await until(() => performance.now() > filled);
    vi.advanceTimersByTime(40 * MINUTE);
    await new Promise((resolve) => setImmediate(resolve));
    expect(closed()).toBe(false);
    start();
    await until(() => ended);
    expect(received).toBe(size);
  });
});
