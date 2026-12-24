import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createNetClient, memoryLog, type NetClient } from '@memfit/net';

export type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export type Fixture = {
  readonly seen: { readonly url: string; readonly headers: IncomingMessage['headers'] }[];
  readonly base: string;
  readonly client: (offline?: boolean) => NetClient;
  /** Replaces the handler for the next requests. */
  readonly answer: (handler: Handler) => void;
  readonly close: () => Promise<void>;
};

/** A loopback HTTP server that records what it was asked, and clients that may call only it. */
export async function startFixture(): Promise<Fixture> {
  const seen: Fixture['seen'] = [];
  let handle: Handler = (_request, response) => response.writeHead(500).end();
  const server = createServer((request, response) => {
    seen.push({ url: request.url ?? '', headers: request.headers });
    handle(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    seen,
    base: `http://${host}`,
    client: (offline = false) =>
      createNetClient({
        offline,
        log: memoryLog(),
        calls: [{ purpose: 'model-download', command: 'test', hosts: [host] }],
      }),
    answer: (handler) => {
      handle = handler;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Bytes without a repeating pattern, so a wrong offset changes the hash. */
export function sampleBytes(size: number): Buffer {
  const blocks: Buffer[] = [];
  for (let i = 0; i * 32 < size; i += 1) {
    blocks.push(createHash('sha256').update(String(i)).digest());
  }
  return Buffer.concat(blocks).subarray(0, size);
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** Serves `body` whole, or from the offset of a `Range: bytes=<n>-` header. */
export function serve(body: Buffer, etag = '"v1"'): Handler {
  return (request, response) => {
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    const rest = body.subarray(from);
    response.writeHead(from > 0 ? 206 : 200, {
      etag,
      'content-length': rest.length,
      ...(from > 0 ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}),
    });
    response.end(rest);
  };
}
