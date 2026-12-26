import { createServer, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { createFakeEngine } from '@memfit/engine-fake';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GATEWAY_CONFIG, startGateway } from '../src/index.ts';
import {
  AUTH,
  call,
  chat,
  codeOf,
  gatewayTo,
  gatewayToFake,
  gatewayToHandler,
  onPort,
  onSocket,
  TOKEN,
} from './helpers.ts';

const ORIGIN = 'https://app.example.org';

/** Sends raw bytes and returns everything the gateway answers until it closes. */
function raw(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(text));
    let answer = '';
    socket.on('data', (data) => {
      answer += data.toString();
    });
    socket.on('error', reject);
    socket.on('close', () => resolve(answer));
  });
}

describe('listener', () => {
  it('is on 127.0.0.1 and on no other address', async () => {
    const { gateway } = await gatewayToFake();
    expect(gateway.url).toBe(`http://127.0.0.1:${gateway.port}`);
    await expect(
      new Promise((resolve, reject) => {
        connect(gateway.port, '::1').on('connect', resolve).on('error', reject);
      }),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('uses the configured port and says so when it is taken', async () => {
    const taken = await onPort(createServer());
    await expect(gatewayToFake({ port: taken })).rejects.toMatchObject({
      code: 'listen-failed',
      message: expect.stringContaining(`127.0.0.1:${taken}: the port is already in use`),
    });
  });

  it('does not start with a bad config, a weak token or an engine without a key', async () => {
    const good = {
      config: DEFAULT_GATEWAY_CONFIG,
      token: TOKEN,
      engine: { kind: 'tcp', port: 1, apiKey: 'k' },
    } as const;
    const start = (change: object) => startGateway({ ...good, ...change });
    await expect(
      start({ config: { ...DEFAULT_GATEWAY_CONFIG, allowedOrigins: ['*'] } }),
    ).rejects.toMatchObject({ code: 'config-invalid' });
    await expect(start({ token: 'secret' })).rejects.toMatchObject({
      code: 'token-invalid',
    });
    await expect(start({ engine: { ...good.engine, apiKey: '' } })).rejects.toMatchObject({
      code: 'token-invalid',
    });
  });
});

describe('token', () => {
  it('lets a request with the token through', async () => {
    const { gateway, reached } = await gatewayToFake();
    expect((await call(gateway.port, { headers: AUTH })).status).toBe(200);
    expect(reached()).toBe(1);
  });

  it('refuses a missing or wrong token before the engine sees the request', async () => {
    const { gateway, reached } = await gatewayToFake();
    for (const authorization of [
      undefined,
      '',
      'Bearer',
      `Bearer ${TOKEN.slice(1)}`,
      `Bearer ${TOKEN}0`,
      `Bearer ${'0'.repeat(64)}`,
      `Basic ${TOKEN}`,
      TOKEN,
    ]) {
      const reply = await call(gateway.port, {
        headers: authorization === undefined ? {} : { authorization },
      });
      expect(reply.status, authorization).toBe(401);
      expect(codeOf(reply)).toBe('invalid_token');
      expect(reply.headers['www-authenticate']).toBe('Bearer');
    }
    const inQuery = await call(gateway.port, {
      path: `/v1/models?api_key=${TOKEN}`,
    });
    expect(inQuery.status).toBe(401);
    expect(reached()).toBe(0);
  });
});

describe('x-api-key', () => {
  const WRONG = '0'.repeat(64);

  it('is accepted in place of a bearer token, and neither header reaches the engine', async () => {
    const seen: string[] = [];
    const gateway = await gatewayToHandler((req, res) => {
      seen.push(...Object.keys(req.headers));
      res.end('ok');
    });
    for (const headers of [{ 'x-api-key': TOKEN }, { ...AUTH, 'x-api-key': TOKEN }]) {
      expect((await call(gateway.port, { headers })).status).toBe(200);
    }
    expect(seen).toContain('host');
    expect(seen).not.toContain('x-api-key');
    expect(seen).not.toContain('authorization');
  });

  it('is refused when it is wrong or differs from the bearer token', async () => {
    const { gateway, reached } = await gatewayToFake();
    for (const headers of [
      { 'x-api-key': '' },
      { 'x-api-key': WRONG },
      { 'x-api-key': `Bearer ${TOKEN}` },
      { 'x-api-key': [TOKEN, WRONG] },
      { ...AUTH, 'x-api-key': WRONG },
      { ...AUTH, 'x-api-key': '' },
      { authorization: `Bearer ${WRONG}`, 'x-api-key': TOKEN },
      { authorization: `Basic ${TOKEN}`, 'x-api-key': TOKEN },
    ]) {
      const reply = await call(gateway.port, { headers });
      expect(reply.status, JSON.stringify(headers)).toBe(401);
      expect(codeOf(reply)).toBe('invalid_token');
    }
    // Node keeps only the first of two Authorization headers unless it is asked for all.
    const twice = [TOKEN, WRONG].map((token) => `Authorization: Bearer ${token}\r\n`).join('');
    const head = `GET /v1/models HTTP/1.1\r\nHost: 127.0.0.1:${gateway.port}\r\n`;
    expect(await raw(gateway.port, `${head}${twice}Connection: close\r\n\r\n`)).toMatch(
      /^HTTP\/1\.1 401 /,
    );
    expect(reached()).toBe(0);
  });
});

describe('path', () => {
  it('passes /v1/... and /health on', async () => {
    const paths: unknown[] = [];
    const gateway = await gatewayToHandler((req, res) => {
      paths.push(req.url);
      res.end('ok');
    });
    const allowed = ['/health', '/health?a=/slots', '/v1/models', '/v1/models/org%2Fname?a=../b'];
    for (const path of allowed) {
      expect((await call(gateway.port, { path, headers: AUTH })).status, path).toBe(200);
    }
    expect(paths).toEqual(allowed);
  });

  it('answers 404 to everything else without a connection to the engine', async () => {
    const { server } = createFakeEngine();
    let connections = 0;
    server.on('connection', () => {
      connections += 1;
    });
    const gateway = await gatewayTo(await onSocket(server));
    for (const path of [
      '/',
      '/slots',
      '/props',
      '/metrics',
      '/health/',
      '/healthz',
      '/v1',
      '/v1/',
      '/v10/models',
      '/V1/models',
      '//v1/models',
      '/slots?/v1/models',
      '/v1/../slots',
      '/v1/./models',
      '/v1//slots',
      '/v1/%2e%2e/slots',
      '/v1/..%2Fslots',
      '/v1/%252e%252e/slots',
      '/v1/..\\slots',
      '/v1/models#/slots',
      '/v1/%zz',
    ]) {
      const reply = await call(gateway.port, { path, headers: AUTH });
      expect(reply.status, path).toBe(404);
      expect(codeOf(reply)).toBe('path_not_allowed');
    }
    // Without the token nothing is said about the path.
    expect((await call(gateway.port, { path: '/slots' })).status).toBe(401);
    expect(connections).toBe(0);
    expect((await call(gateway.port, { headers: AUTH })).status).toBe(200);
    expect(connections).toBe(1);
  });
});

describe('content type', () => {
  it('passes a JSON body, and a request without a body whatever its type', async () => {
    const { gateway } = await gatewayToFake();
    for (const type of ['application/json', 'Application/JSON; charset=utf-8']) {
      const headers = { ...AUTH, 'content-type': type };
      expect((await call(gateway.port, { ...chat('hello'), headers })).status, type).toBe(200);
    }
    const headers = { ...AUTH, 'content-type': 'text/plain', 'content-length': 0 };
    expect((await call(gateway.port, { headers })).status).toBe(200);
  });

  it('refuses any other body with 415 before the engine sees it', async () => {
    const { gateway, reached } = await gatewayToFake();
    for (const type of [
      undefined,
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'text/plain',
      'text/plain; application/json',
      'application/jsonp',
    ]) {
      for (const framing of [{}, { 'transfer-encoding': 'chunked' }]) {
        const headers = {
          ...AUTH,
          ...framing,
          ...(type === undefined ? {} : { 'content-type': type }),
        };
        const reply = await call(gateway.port, { ...chat('hello'), headers });
        expect(reply.status, String(type)).toBe(415);
        expect(codeOf(reply)).toBe('unsupported_media_type');
      }
    }
    const head =
      `POST /v1/completions HTTP/1.1\r\nHost: 127.0.0.1:${gateway.port}\r\n` +
      `Authorization: Bearer ${TOKEN}\r\nConnection: close\r\nContent-Length: 2\r\n`;
    const twoTypes = 'Content-Type: application/json\r\nContent-Type: text/plain\r\n';
    expect(await raw(gateway.port, `${head}${twoTypes}\r\n{}`)).toMatch(/^HTTP\/1\.1 415 /);
    expect(reached()).toBe(0);
  });
});

describe('Host', () => {
  it('accepts the two loopback names with the port', async () => {
    const { gateway } = await gatewayToFake();
    for (const name of ['127.0.0.1', 'localhost', 'LOCALHOST']) {
      const host = `${name}:${gateway.port}`;
      expect((await call(gateway.port, { headers: { ...AUTH, host } })).status, host).toBe(200);
    }
  });

  it('refuses a foreign or rebinding Host even with the token', async () => {
    const { gateway, reached } = await gatewayToFake();
    const { port } = gateway;
    for (const host of [
      `rebind.example.org:${port}`,
      `127.0.0.1.example.org:${port}`,
      `localhost.example.org:${port}`,
      `localhost.:${port}`,
      `0.0.0.0:${port}`,
      `[::1]:${port}`,
      `localhost:${port === 1 ? 2 : port - 1}`,
      'localhost',
      '127.0.0.1',
    ]) {
      const reply = await call(port, { headers: { ...AUTH, host } });
      expect(reply.status, host).toBe(403);
      expect(codeOf(reply)).toBe('host_not_allowed');
    }
    expect(reached()).toBe(0);
  });

  it('refuses two Host headers and an absolute request target', async () => {
    const { gateway, reached } = await gatewayToFake();
    const rest = `Authorization: Bearer ${TOKEN}\r\nConnection: close\r\n\r\n`;
    const own = `Host: 127.0.0.1:${gateway.port}\r\n`;
    expect(
      await raw(gateway.port, `GET / HTTP/1.1\r\n${own}Host: a.example.org\r\n${rest}`),
    ).toMatch(/^HTTP\/1\.1 40[03] /);
    expect(await raw(gateway.port, `GET http://a.example.org/ HTTP/1.1\r\n${own}${rest}`)).toMatch(
      /^HTTP\/1\.1 400 /,
    );
    expect(reached()).toBe(0);
  });
});

describe('Origin', () => {
  const preflight = {
    'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization,content-type',
  };

  it('refuses every origin by default, without CORS headers', async () => {
    const { gateway, reached } = await gatewayToFake();
    for (const origin of [ORIGIN, 'null', gateway.url]) {
      for (const options of [
        { headers: { ...AUTH, origin } },
        { method: 'OPTIONS', headers: { origin, ...preflight } },
      ]) {
        const reply = await call(gateway.port, options);
        expect(reply.status, origin).toBe(403);
        expect(codeOf(reply)).toBe('origin_not_allowed');
        expect(Object.keys(reply.headers).join()).not.toContain('access-control');
      }
    }
    expect(reached()).toBe(0);
  });

  it('sends no CORS headers to a client without an Origin', async () => {
    const { gateway } = await gatewayToFake({ allowedOrigins: [ORIGIN] });
    const reply = await call(gateway.port, { headers: AUTH });
    expect(reply.status).toBe(200);
    expect(Object.keys(reply.headers).join()).not.toContain('access-control');
  });

  it('answers the preflight of a listed origin itself and still asks for the token', async () => {
    const { gateway, reached } = await gatewayToFake({
      allowedOrigins: [ORIGIN],
    });
    const allowed = await call(gateway.port, {
      method: 'OPTIONS',
      headers: { origin: ORIGIN, ...preflight },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers).toMatchObject({
      'access-control-allow-origin': ORIGIN,
      'access-control-allow-headers': 'authorization,content-type',
      vary: 'Origin',
    });
    expect(allowed.headers['access-control-allow-credentials']).toBeUndefined();
    const noToken = await call(gateway.port, { headers: { origin: ORIGIN } });
    expect(noToken.status).toBe(401);
    // Readable by the page, so it can show what is wrong.
    expect(noToken.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(reached()).toBe(0);

    const other = await call(gateway.port, {
      headers: { ...AUTH, origin: `${ORIGIN}:8443` },
    });
    expect(other.status).toBe(403);
  });

  it('replaces the CORS headers of an engine that reflects every origin', async () => {
    const gateway = await gatewayToHandler(
      (_req, res) => {
        res.writeHead(200, {
          'access-control-allow-origin': 'https://evil.example.org',
          'access-control-allow-credentials': 'true',
          vary: 'Accept-Encoding',
        });
        res.end('ok');
      },
      { allowedOrigins: [ORIGIN] },
    );
    const plain = await call(gateway.port, { headers: AUTH });
    expect(Object.keys(plain.headers).join()).not.toContain('access-control');
    const listed = await call(gateway.port, {
      headers: { ...AUTH, origin: ORIGIN },
    });
    expect(listed.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(listed.headers['access-control-allow-credentials']).toBeUndefined();
    expect(listed.headers.vary).toBe('Accept-Encoding, Origin');
  });
});

describe('caps', () => {
  it('refuses a declared oversized body before the engine sees it', async () => {
    const { gateway, reached } = await gatewayToFake({
      limits: { requestBytes: 1000 },
    });
    const reply = await call(gateway.port, chat('x'.repeat(1000)));
    expect(reply.status).toBe(413);
    expect(codeOf(reply)).toBe('request_too_large');
    expect(reached()).toBe(0);
    expect((await call(gateway.port, chat('x'))).status).toBe(200);
  });

  it('decides on the declared size without waiting for the body', async () => {
    const { gateway } = await gatewayToFake({ limits: { requestBytes: 1000 } });
    const head =
      `POST /v1/completions HTTP/1.1\r\nHost: 127.0.0.1:${gateway.port}\r\n` +
      'Content-Type: application/json\r\n' +
      `Authorization: Bearer ${TOKEN}\r\nContent-Length: 1001\r\n`;
    expect(await raw(gateway.port, `${head}\r\n`)).toMatch(/^HTTP\/1\.1 413 /);
    // A refused client is not asked for the body first.
    expect(await raw(gateway.port, `${head}Expect: 100-continue\r\n\r\n`)).toMatch(
      /^HTTP\/1\.1 413 /,
    );
  });

  it('stops a chunked body at the cap and drops the engine request', async () => {
    let complete = false;
    const gateway = await gatewayToHandler(
      (req) => {
        req.on('end', () => {
          complete = true;
        });
        req.on('error', () => {});
        req.resume();
      },
      { limits: { requestBytes: 1000 } },
    );
    // The client announces `Connection: close` and still gets to read the answer.
    const reply = await call(gateway.port, {
      ...chat(''),
      headers: { ...AUTH, 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      body: Buffer.alloc(2 * 1024 * 1024, 'x'),
    });
    expect(reply.status).toBe(413);
    expect(complete).toBe(false);
  });

  it('refuses headers over the cap', async () => {
    const { gateway, reached } = await gatewayToFake({
      limits: { headerBytes: 2048 },
    });
    const reply = await call(gateway.port, {
      headers: { ...AUTH, 'x-long': 'x'.repeat(4096) },
    });
    expect(reply.status).toBe(431);
    expect(reached()).toBe(0);
  });

  it('refuses one stream too many and frees the place when a stream ends', async () => {
    const waiting: ServerResponse[] = [];
    const gateway = await gatewayToHandler((_req, res) => void waiting.push(res), {
      limits: { concurrentStreams: 1 },
    });
    const first = call(gateway.port, { headers: AUTH });
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    const second = await call(gateway.port, { headers: AUTH });
    expect(second.status).toBe(429);
    expect(codeOf(second)).toBe('too_many_streams');
    expect(second.headers['retry-after']).toBe('1');
    waiting[0]?.end('done');
    expect((await first).body).toBe('done');
    const third = call(gateway.port, { headers: AUTH });
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]?.end('again');
    expect((await third).body).toBe('again');
  });
});

describe('privacy', () => {
  it('writes nothing and repeats nothing of the request in an error', async () => {
    const out = vi.spyOn(process.stdout, 'write');
    const err = vi.spyOn(process.stderr, 'write');
    try {
      const secret = 'a very private prompt';
      const { gateway } = await gatewayToFake();
      expect((await call(gateway.port, chat(secret))).status).toBe(200);
      const dead = await gatewayTo({
        kind: 'tcp',
        port: await freePort(),
        apiKey: 'k',
      });
      const reply = await call(dead.port, chat(secret));
      expect(reply.status).toBe(502);
      expect(codeOf(reply)).toBe('engine_unreachable');
      expect(reply.body).not.toContain(secret);
      const written = [...out.mock.calls, ...err.mock.calls].map(([text]) => String(text)).join('');
      expect(written).not.toContain(secret);
      expect(written).not.toContain(TOKEN);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  });
});

/** A port nothing listens on. */
async function freePort(): Promise<number> {
  const server = createServer();
  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
  });
  await new Promise((resolve) => server.close(resolve));
  return port;
}
