import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { netCallSchema } from '@memfit/contracts';
import {
  NetHostError,
  NetLogError,
  NetOfflineError,
  NetRefusedError,
  NetRequestError,
  createNetClient,
  memoryLog,
  type NetLog,
  type OutboundCall,
} from '../src/index.ts';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** A loopback HTTP server that records what it was asked. */
async function fixtureServer(handler: Handler) {
  const seen: { url: string; method: string; headers: IncomingMessage['headers'] }[] = [];
  const server: Server = createServer((request, response) => {
    seen.push({
      url: request.url ?? '',
      method: request.method ?? '',
      headers: request.headers,
    });
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    seen,
    host: `127.0.0.1:${port}`,
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('createNetClient', () => {
  let server: Awaited<ReturnType<typeof fixtureServer>>;
  let other: Awaited<ReturnType<typeof fixtureServer>>;
  let calls: OutboundCall[];

  beforeEach(async () => {
    server = await fixtureServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://fixture');
      if (url.pathname === '/redirect') {
        response.writeHead(302, { location: `/file.bin?signature=abc` }).end();
      } else if (url.pathname === '/away') {
        response.writeHead(302, { location: `${other.base}/elsewhere` }).end();
      } else if (url.pathname === '/loop') {
        response.writeHead(302, { location: '/loop' }).end();
      } else if (url.pathname === '/nowhere') {
        response.writeHead(302).end();
      } else if (url.pathname === '/odd') {
        response.writeHead(302, { location: 'ftp://example.org/file' }).end();
      } else if (url.pathname === '/missing') {
        response.writeHead(404, { 'content-type': 'text/plain' }).end('not here');
      } else if (url.pathname === '/slow') {
        // Never answers.
      } else if (url.pathname === '/cut') {
        response.writeHead(200, { 'content-length': '100' });
        response.write('half');
        setTimeout(() => response.destroy(), 20);
      } else if (request.headers.range === 'bytes=4-') {
        response.writeHead(206, { 'content-range': 'bytes 4-9/10' }).end('456789');
      } else {
        response.writeHead(200, { 'content-type': 'application/octet-stream' }).end('0123456789');
      }
    });
    other = await fixtureServer((_request, response) => {
      response.writeHead(200).end('elsewhere');
    });
    calls = [{ purpose: 'test-fixture', command: 'test', hosts: [server.host] }];
  });

  afterEach(async () => {
    await server.close();
    await other.close();
  });

  const online = (log: NetLog = memoryLog()) => createNetClient({ offline: false, calls, log });

  describe('--offline', () => {
    it('refuses every call with a clear error and opens no connection', async () => {
      const log = memoryLog();
      const fetchSpy = vi.fn<typeof fetch>();
      const client = createNetClient({ offline: true, calls, log, fetch: fetchSpy });

      for (const method of ['GET', 'HEAD'] as const) {
        const error = await client
          .request({ url: `${server.base}/file.bin?x=1`, purpose: 'test-fixture', method })
          .catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(NetOfflineError);
        expect(error).toBeInstanceOf(NetRefusedError);
        expect((error as Error).message).toBe(
          `offline (--offline): refused ${method} http://${server.host}/file.bin (test-fixture)`,
        );
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(server.seen).toEqual([]);
      expect(log.calls.map((call) => [call.outcome, call.status, call.path])).toEqual([
        ['refused-offline', null, '/file.bin'],
        ['refused-offline', null, '/file.bin'],
      ]);
    });

    it('refuses a host it would also refuse online, and the documented hosts', async () => {
      const log = memoryLog();
      const fetchSpy = vi.fn<typeof fetch>();
      const client = createNetClient({ offline: true, log, fetch: fetchSpy });
      await expect(
        client.request({ url: 'https://huggingface.co/a/b', purpose: 'model-download' }),
      ).rejects.toBeInstanceOf(NetOfflineError);
      await expect(
        client.request({ url: 'https://example.org/', purpose: 'model-download' }),
      ).rejects.toBeInstanceOf(NetOfflineError);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('the host allow-list', () => {
    it('refuses a host that is not listed for the purpose and opens no connection', async () => {
      const log = memoryLog();
      const client = online(log);
      const error = await client
        .request({ url: `${other.base}/file.bin`, purpose: 'test-fixture' })
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(NetHostError);
      expect((error as Error).message).toBe(
        `refused GET http://${other.host}/file.bin (test-fixture): host ${other.host} is not on the allow-list for "test-fixture"`,
      );
      expect(other.seen).toEqual([]);
      expect(log.calls.map((call) => [call.outcome, call.host])).toEqual([
        ['refused-host', other.host],
      ]);
      expect((error as NetHostError).call).toEqual(log.calls[0]);
    });

    it('refuses the default hosts of another purpose and an undocumented purpose', async () => {
      const fetchSpy = vi.fn<typeof fetch>();
      const client = createNetClient({ offline: false, log: memoryLog(), fetch: fetchSpy });
      await expect(
        client.request({ url: 'https://example.org/x', purpose: 'model-download' }),
      ).rejects.toThrow('host example.org is not on the allow-list for "model-download"');
      await expect(
        client.request({ url: 'https://huggingface.co/x', purpose: 'usage-report' }),
      ).rejects.toThrow('"usage-report" is not a documented purpose');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('refuses plain http to another machine, credentials in the URL and other schemes', async () => {
      const log = memoryLog();
      const fetchSpy = vi.fn<typeof fetch>();
      const client = createNetClient({
        offline: false,
        calls: [{ purpose: 'test-fixture', command: 'test', hosts: ['example.org'] }],
        log,
        fetch: fetchSpy,
      });
      const refused = (url: string) => client.request({ url, purpose: 'test-fixture' });
      await expect(refused('http://example.org/x')).rejects.toThrow('is not https');
      await expect(refused('https://user:hunter2@example.org/x')).rejects.toThrow(
        'the URL carries credentials',
      );
      await expect(refused('ftp://example.org/x')).rejects.toBeInstanceOf(NetHostError);
      await expect(refused('not a url')).rejects.toThrow('malformed URL');
      await expect(
        client.request({ url: 'https://example.org/', purpose: 'Bad Purpose' }),
      ).rejects.toThrow('malformed purpose');
      expect(fetchSpy).not.toHaveBeenCalled();
      // No log line can name a user, a password or a scheme other than http(s).
      expect(JSON.stringify(log.calls)).not.toContain('hunter2');
      expect(log.calls.map((call) => call.outcome)).toEqual(['refused-host', 'refused-host']);
    });

    it('refuses a request header that could carry a credential', async () => {
      const client = online();
      for (const name of ['Authorization', 'cookie', 'x-api-key']) {
        await expect(
          client.request({
            url: `${server.base}/file.bin`,
            purpose: 'test-fixture',
            headers: { [name]: 'value' },
          }),
        ).rejects.toThrow(`refused a call with the request header "${name}"`);
      }
      expect(server.seen).toEqual([]);
    });
  });

  describe('a call it makes', () => {
    it('returns the response and logs it without the query string', async () => {
      const log = memoryLog();
      const response = await online(log).request({
        url: `${server.base}/file.bin?token=abc#part`,
        purpose: 'test-fixture',
      });
      expect(response.status).toBe(200);
      expect(text(response.body)).toBe('0123456789');
      expect(response.headers.get('content-type')).toBe('application/octet-stream');
      expect(response.calls).toEqual(log.calls);

      expect(log.calls).toHaveLength(1);
      const [call] = log.calls;
      expect(netCallSchema.parse(call)).toEqual(call);
      expect(call).toMatchObject({
        purpose: 'test-fixture',
        method: 'GET',
        scheme: 'http',
        host: server.host,
        path: '/file.bin',
        outcome: 'response',
        status: 200,
        bytesSent: 0,
        bytesReceived: 10,
      });
      expect(JSON.stringify(call)).not.toContain('abc');
    });

    it('sends no cookie, no credential and no body, and identifies itself only as memfit', async () => {
      await online().request({ url: `${server.base}/file.bin`, purpose: 'test-fixture' });
      const [seen] = server.seen;
      expect(seen?.method).toBe('GET');
      expect(seen?.headers['user-agent']).toBe('memfit');
      expect(seen?.headers['accept-encoding']).toBe('identity');
      for (const name of ['cookie', 'authorization', 'content-length', 'content-type', 'referer']) {
        expect(seen?.headers[name], name).toBeUndefined();
      }
    });

    it('returns an error status instead of throwing', async () => {
      const log = memoryLog();
      const response = await online(log).request({
        url: `${server.base}/missing`,
        purpose: 'test-fixture',
      });
      expect(response.status).toBe(404);
      expect(text(response.body)).toBe('not here');
      expect(log.calls.map((call) => [call.outcome, call.status])).toEqual([['response', 404]]);
    });

    it('hands the body to a sink and forwards a range', async () => {
      const log = memoryLog();
      const chunks: string[] = [];
      const heads: number[] = [];
      const response = await online(log).request({
        url: `${server.base}/file.bin`,
        purpose: 'test-fixture',
        headers: { Range: 'bytes=4-' },
        receive: (head) => {
          heads.push(head.status);
          return head.status === 206 ? (chunk) => void chunks.push(text(chunk)) : undefined;
        },
      });
      expect(server.seen[0]?.headers.range).toBe('bytes=4-');
      expect(heads).toEqual([206]);
      expect(chunks.join('')).toBe('456789');
      expect(response.body).toHaveLength(0);
      expect(response.headers.get('content-range')).toBe('bytes 4-9/10');
      expect(log.calls[0]).toMatchObject({ status: 206, bytesReceived: 6 });
    });

    it('answers a HEAD request without a body', async () => {
      const log = memoryLog();
      const response = await online(log).request({
        url: `${server.base}/file.bin`,
        purpose: 'test-fixture',
        method: 'HEAD',
      });
      expect(response.status).toBe(200);
      expect(response.body).toHaveLength(0);
      expect(log.calls[0]).toMatchObject({ method: 'HEAD', bytesReceived: 0 });
    });

    it('fails when a buffered body is larger than the limit, and logs what arrived', async () => {
      const log = memoryLog();
      const error = await online(log)
        .request({ url: `${server.base}/file.bin`, purpose: 'test-fixture', maxBufferedBytes: 4 })
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(NetRequestError);
      expect((error as Error).message).toContain('the response is larger than 4 bytes');
      expect(log.calls).toHaveLength(1);
      expect(log.calls[0]).toMatchObject({ outcome: 'response', status: 200 });
      expect(log.calls[0]?.bytesReceived).toBeGreaterThan(4);
    });

    it('fails when the sink rejects or the body is cut', async () => {
      const log = memoryLog();
      const client = online(log);
      await expect(
        client.request({
          url: `${server.base}/file.bin`,
          purpose: 'test-fixture',
          receive: () => () => Promise.reject(new Error('disk full')),
        }),
      ).rejects.toThrow('disk full');
      await expect(
        client.request({ url: `${server.base}/cut`, purpose: 'test-fixture' }),
      ).rejects.toBeInstanceOf(NetRequestError);
      expect(log.calls.map((call) => call.outcome)).toEqual(['response', 'response']);
      expect(log.calls[1]).toMatchObject({ path: '/cut', status: 200, bytesReceived: 4 });
    });

    it('logs a call that got no response as an error', async () => {
      const log = memoryLog();
      const closed = other.host;
      await other.close();
      const client = createNetClient({
        offline: false,
        calls: [{ purpose: 'test-fixture', command: 'test', hosts: [closed] }],
        log,
      });
      const error = await client
        .request({ url: `http://${closed}/x`, purpose: 'test-fixture' })
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(NetRequestError);
      expect((error as Error).message).toContain(`GET http://${closed}/x (test-fixture) failed`);
      expect(log.calls.map((call) => [call.outcome, call.status])).toEqual([['error', null]]);
    });

    it('gives up when the response head does not arrive in time', async () => {
      const log = memoryLog();
      await expect(
        online(log).request({
          url: `${server.base}/slow`,
          purpose: 'test-fixture',
          headTimeoutMs: 50,
        }),
      ).rejects.toBeInstanceOf(NetRequestError);
      expect(log.calls.map((call) => call.outcome)).toEqual(['error']);
    });

    it('stops when the caller aborts', async () => {
      const log = memoryLog();
      const controller = new AbortController();
      const pending = online(log).request({
        url: `${server.base}/slow`,
        purpose: 'test-fixture',
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 20);
      await expect(pending).rejects.toBeInstanceOf(NetRequestError);
      expect(log.calls.map((call) => call.outcome)).toEqual(['error']);
    });
  });

  describe('redirects', () => {
    it('follows a redirect to an allowed host and logs each hop', async () => {
      const log = memoryLog();
      const response = await online(log).request({
        url: `${server.base}/redirect`,
        purpose: 'test-fixture',
        headers: { range: 'bytes=4-' },
      });
      expect(response.status).toBe(206);
      expect(text(response.body)).toBe('456789');
      expect(response.url).toBe(`${server.base}/file.bin?signature=abc`);
      expect(server.seen.map((seen) => seen.headers.range)).toEqual(['bytes=4-', 'bytes=4-']);
      expect(log.calls.map((call) => [call.path, call.status])).toEqual([
        ['/redirect', 302],
        ['/file.bin', 206],
      ]);
      expect(JSON.stringify(log.calls)).not.toContain('signature');
    });

    it('refuses a redirect to a host that is not allowed', async () => {
      const log = memoryLog();
      await expect(
        online(log).request({ url: `${server.base}/away`, purpose: 'test-fixture' }),
      ).rejects.toBeInstanceOf(NetHostError);
      expect(other.seen).toEqual([]);
      expect(log.calls.map((call) => [call.outcome, call.host, call.path])).toEqual([
        ['response', server.host, '/away'],
        ['refused-host', other.host, '/elsewhere'],
      ]);
    });

    it('stops after five redirects, without a location and on another scheme', async () => {
      const log = memoryLog();
      const client = online(log);
      const failing = (path: string) =>
        client.request({ url: `${server.base}${path}`, purpose: 'test-fixture' });
      await expect(failing('/loop')).rejects.toThrow('too many redirects');
      expect(log.calls).toHaveLength(6);
      await expect(failing('/nowhere')).rejects.toThrow('a redirect without a location');
      await expect(failing('/odd')).rejects.toThrow('malformed redirect');
      expect(log.calls.every((call) => call.outcome === 'response' && call.status === 302)).toBe(
        true,
      );
    });
  });

  describe('the call log', () => {
    it('makes no call when the log cannot be written', async () => {
      const fetchSpy = vi.fn<typeof fetch>();
      const log: NetLog = {
        open: () => Promise.reject(new Error('EACCES')),
        append: () => Promise.resolve(),
      };
      const client = createNetClient({ offline: false, calls, log, fetch: fetchSpy });
      const error = await client
        .request({ url: `${server.base}/file.bin`, purpose: 'test-fixture' })
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(NetLogError);
      expect(error).toBeInstanceOf(NetRefusedError);
      expect((error as Error).message).toBe('cannot write the call log, no call is made: EACCES');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('reports a line that could not be appended', async () => {
      const log: NetLog = {
        open: () => Promise.resolve(),
        append: () => Promise.reject(new Error('ENOSPC')),
      };
      await expect(
        createNetClient({ offline: false, calls, log }).request({
          url: `${server.base}/file.bin`,
          purpose: 'test-fixture',
        }),
      ).rejects.toThrow('cannot write the call log: ENOSPC');
    });

    it('stamps a call with the injected clocks', async () => {
      const log = memoryLog();
      let tick = 1000;
      const client = createNetClient({
        offline: false,
        calls,
        log,
        now: () => new Date('2026-12-24T09:30:00.000Z'),
        clock: () => (tick += 250),
      });
      await client.request({ url: `${server.base}/file.bin`, purpose: 'test-fixture' });
      expect(log.calls[0]).toMatchObject({ at: '2026-12-24T09:30:00.000Z', durationMs: 250 });
    });
  });
});
