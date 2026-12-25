import { mkdtemp, rm } from 'node:fs/promises';
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
  type RequestListener,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createFakeEngine, type FakeEngineOptions } from '@memfit/engine-fake';
import { onTestFinished } from 'vitest';
import {
  createRunDir,
  DEFAULT_GATEWAY_CONFIG,
  startGateway,
  type EngineAddress,
  type GatewayHandle,
} from '../src/index.ts';

export const TOKEN = 'ab'.repeat(32);
export const AUTH = { authorization: `Bearer ${TOKEN}` };

/** A short private directory: a UNIX socket path has only 104 bytes on macOS. */
export async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp('/tmp/memfit-gw-');
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** Listens on a socket in a fresh run directory and closes when the test ends. */
export async function onSocket(server: Server): Promise<EngineAddress & { kind: 'unix' }> {
  const { socketPath } = await createRunDir(join(await temporaryDir(), 'run'));
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  onTestFinished(() => closeServer(server));
  return { kind: 'unix', path: socketPath };
}

export async function onPort(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => closeServer(server));
  return (server.address() as AddressInfo).port;
}

type Config = typeof DEFAULT_GATEWAY_CONFIG;
export type Overrides = Partial<Omit<Config, 'limits'>> & {
  limits?: Partial<Config['limits']>;
};

export async function gatewayTo(
  engine: EngineAddress,
  { limits, ...rest }: Overrides = {},
): Promise<GatewayHandle> {
  const gateway = await startGateway({
    config: {
      ...DEFAULT_GATEWAY_CONFIG,
      ...rest,
      limits: { ...DEFAULT_GATEWAY_CONFIG.limits, ...limits },
    },
    token: TOKEN,
    engine,
  });
  onTestFinished(() => gateway.close());
  return gateway;
}

/** A gateway in front of FakeEngine, and the number of requests that reached the engine. */
export async function gatewayToFake(
  overrides: Overrides = {},
  options: FakeEngineOptions = {},
): Promise<{ gateway: GatewayHandle; reached: () => number }> {
  const { server } = createFakeEngine(options);
  let count = 0;
  server.on('request', () => {
    count += 1;
  });
  return {
    gateway: await gatewayTo(await onSocket(server), overrides),
    reached: () => count,
  };
}

export async function gatewayToHandler(
  listener: RequestListener,
  overrides: Overrides = {},
): Promise<GatewayHandle> {
  return gatewayTo(await onSocket(createServer(listener)), overrides);
}

export type Reply = {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
};

export type Call = {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: OutgoingHttpHeaders;
  readonly body?: string | Buffer;
};

/** Plain HTTP client: unlike fetch, it can send any Host and Origin. */
export function call(port: number, options: Call = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: options.path ?? '/v1/models',
        headers: options.headers ?? {},
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

export const codeOf = (reply: Reply): unknown =>
  (JSON.parse(reply.body) as { error: { code: unknown } }).error.code;

export const chat = (content: string, extra: Record<string, unknown> = {}): Call => ({
  method: 'POST',
  path: '/v1/chat/completions',
  headers: { ...AUTH, 'content-type': 'application/json' },
  body: JSON.stringify({
    messages: [{ role: 'user', content }],
    max_tokens: 4,
    ...extra,
  }),
});
