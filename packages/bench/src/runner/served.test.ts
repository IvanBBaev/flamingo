import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { availableParallelism, homedir, loadavg, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { benchFailureSchema, benchRecordSchema, type BenchRecord } from '@memfit/contracts';
import { fakeEngineArgs, FAKE_ENGINE_BIN, startFakeEngine } from '@memfit/engine-fake';
import type { FakeEngineOptions } from '@memfit/engine-fake';
import { memoryBreakdown, readGgufSummary } from '@memfit/gguf-meta';
import { planFiller, writeFillerFile } from '../phases/cache/gguf-filler.ts';
import { describeModel, fileSha256 } from '../record/index.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import { runBench, type BenchCollaborators, type OpenEngine } from './index.ts';
import { askServedModel, servedModelReason } from './served.ts';

const TIMEOUT_MS = (loadavg()[0] ?? 0) > availableParallelism() ? 180_000 : 30_000;
const SHAPE = { embedding: 64, heads: 8, kvHeads: 2, maxFeedForward: 128, contextLength: 32_768 };
const REASON = 'engine serves another model: ';

let dir = '';
/** A synthetic GGUF whose name claims another quantisation than its header. */
let model = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-served-'));
  model = join(dir, 'tiny-Q4_K_M.gguf');
  const plan = planFiller(300_000, SHAPE);
  if (plan === null) throw new Error('no filler');
  await writeFillerFile(model, plan);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A loopback server with one handler; returns its `/v1` base and the requests it got. */
async function serve(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ base: string; seen: string[] }> {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    handler(request, response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  closers.push(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

const list = (...ids: unknown[]) =>
  JSON.stringify({ object: 'list', data: ids.map((id) => ({ id })) });

describe('askServedModel (P0-61)', () => {
  it('asks /models under the base path once and returns the name', async () => {
    const { base, seen } = await serve((_, response) => response.end(list('qwen3-8b')));
    expect(await askServedModel(base, model)).toBe('qwen3-8b');
    expect(seen).toEqual(['GET /v1/models']);
  });

  it.each([
    ['an error status', 404, '{}'],
    ['a server error with a list', 500, list('x')],
    ['no JSON', 200, 'hello'],
    ['null', 200, 'null'],
    ['no list', 200, '{"data":{}}'],
    ['an empty list', 200, list()],
    ['entries without a name', 200, list(null, 3, '', ' ')],
    ['several names and none is the model', 200, list('org/a', '/models/other.gguf')],
  ])('gives null for %s', async (_, status, body) => {
    const { base } = await serve((_request, response) => {
      response.statusCode = status;
      response.end(body);
    });
    expect(await askServedModel(base, model)).toBeNull();
  });

  it('gives null when the engine is gone, redirects, never answers or the run is aborted', async () => {
    const gone = await serve(() => undefined);
    await closers.pop()?.();
    expect(await askServedModel(gone.base, model)).toBeNull();
    const redirect = await serve((_, response) => {
      response.writeHead(302, { location: 'http://192.0.2.1/v1/models' }).end();
    });
    expect(await askServedModel(redirect.base, model)).toBeNull();
    const silent = await serve(() => undefined);
    expect(await askServedModel(silent.base, model, undefined, 50)).toBeNull();
    expect(await askServedModel(silent.base, model, AbortSignal.abort(), 600_000)).toBeNull();
  });

  it('refuses a host that is not loopback', async () => {
    await expect(askServedModel('http://192.0.2.1/v1', model)).rejects.toThrow(/loopback/);
  });

  it('picks the requested model out of several names', async () => {
    const { base } = await serve((_, response) => response.end(list('org/a', model, '/b.gguf')));
    expect(await askServedModel(base, model)).toBe(model);
  });
});

describe('servedModelReason (P0-61)', () => {
  it('accepts an alias, no name and every spelling of the requested file', async () => {
    const link = join(dir, 'link.gguf');
    await symlink(model, link);
    const names = [
      null,
      'unknown',
      'qwen3-8b',
      'mlx-community/Qwen3-8B-4bit',
      model,
      await realpath(model),
      basename(model),
      `./models/${basename(model)}`,
    ];
    for (const name of names) expect(await servedModelReason(name, model)).toBeUndefined();
    for (const name of [link, await realpath(model), basename(model)])
      expect(await servedModelReason(name, link)).toBeUndefined();
    const inHome = join(homedir(), 'models', 'm.gguf');
    expect(await servedModelReason('~/models/m.gguf', inHome)).toBeUndefined();
  });

  it('accepts a file inside the requested directory, not one beside it', async () => {
    const models = join(dir, 'models');
    await mkdir(models);
    expect(await servedModelReason(join(models, 'a.gguf'), models)).toBeUndefined();
    expect(await servedModelReason(`${models}-2/a.gguf`, models)).toBe(
      `${REASON}${models}-2/a.gguf`,
    );
    expect(await servedModelReason(`${models}/../a`, models)).toBe(`${REASON}${models}/../a`);
  });

  it.each(['/other/tiny-Q4_K_M.gguf', '/models/other', 'other.gguf', '../other.GGUF', '~/o/m'])(
    'names another file: %s',
    async (name) => {
      expect(await servedModelReason(name, model)).toBe(`${REASON}${name}`);
    },
  );
});

/** Opens FakeEngine children; `servedPerLaunch` renames the model of single launches. */
function opener(options: FakeEngineOptions, servedPerLaunch: (string | null)[] = []): OpenEngine {
  let launches = 0;
  return () =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      basePath: '/v1',
      logprobs: true,
      async launch(values) {
        const servedModel = servedPerLaunch[launches++] ?? options.servedModel ?? null;
        const own = {
          decodeRate: 100_000,
          prefillRate: 10_000_000,
          ...options,
          model: values.model,
          servedModel,
          ctx: values.ctx,
        };
        const handle = await startFakeEngine(own, { spawn });
        return {
          baseUrl: handle.url,
          pid: handle.pid,
          argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(own)],
          stop: () => handle.stop(),
        };
      },
    });
}

let runs = 0;
async function bench(
  options: FakeEngineOptions,
  overrides: Partial<BenchCollaborators> = {},
  extra: { ctx?: number; model?: string; cache?: 'cold' | 'warm' } = {},
) {
  const out = join(dir, `run-${++runs}`);
  const result = await runBench(
    {
      flags: {
        recipe: join(dir, 'fake.json'),
        model,
        ctx: 32_768,
        reps: 1,
        parity: false,
        out,
        workloads: ['sustained'],
        ...extra,
      },
      command: ['memfit', 'bench'],
    },
    {
      ...matrixFakes(out),
      home: dir,
      warn: () => undefined,
      openEngine: opener(options),
      ...overrides,
    },
  );
  return { out, result };
}

/** The only record of a run as it is on disk, and its text. */
async function recordOf(
  run: ReturnType<typeof bench>,
): Promise<{ record: BenchRecord; text: string }> {
  const { result } = await run;
  expect(result.paths).toHaveLength(1);
  const text = await readFile(result.paths[0] ?? '', 'utf8');
  return { record: benchRecordSchema.parse(JSON.parse(text)), text };
}
const served = (record: BenchRecord) =>
  record.validity.reasons.filter((reason) => reason.startsWith(REASON));

describe('model facts and the served model in a record (P0-61)', () => {
  it(
    'AC1, AC2: the record has the facts of the header and the estimate for its context',
    async () => {
      const summary = await readGgufSummary(model);
      for (const ctx of [16_384, 32_768]) {
        const { record } = await recordOf(bench({}, {}, { ctx }));
        expect(record.model).toEqual({
          file: basename(model),
          sha256: await fileSha256(model),
          sizeBytes: summary.fileBytes,
          quant: 'F16',
          arch: 'llama',
          experts: null,
          estimate: memoryBreakdown(summary, ctx),
        });
      }
    },
    TIMEOUT_MS,
  );

  it(
    'AC3: another file gives the reason, with the home directory redacted',
    async () => {
      const other = join(dir, 'models', 'other.gguf');
      const { record, text } = await recordOf(bench({ servedModel: other }));
      expect(record.engine.servedModel).toBe('~/models/other.gguf');
      expect(served(record)).toEqual([`${REASON}~/models/other.gguf`]);
      expect(record.validity.status).toBe('INVALID');
      expect(text).not.toContain(dir);
    },
    TIMEOUT_MS,
  );

  it(
    'AC3: the requested file, an alias and no answer give no reason',
    async () => {
      const same = await recordOf(bench({}));
      expect(same.record.engine.servedModel).toBe('~/tiny-Q4_K_M.gguf');
      expect(served(same.record)).toEqual([]);
      const alias = await recordOf(bench({ servedModel: 'org/some-model' }));
      expect(alias.record.engine.servedModel).toBe('org/some-model');
      expect(served(alias.record)).toEqual([]);
      const none = await recordOf(bench({}, { servedModel: () => Promise.resolve(null) }));
      expect(none.record.engine.servedModel).toBe('unknown');
      expect(served(none.record)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'AC3: one cold launch of several that serves another file is enough',
    async () => {
      // The first launch is the sizing pass, which is not asked.
      const openEngine = opener({}, [null, null, '/elsewhere/b.gguf', null]);
      const out = join(dir, `run-${++runs}`);
      const result = await runBench(
        {
          flags: {
            recipe: join(dir, 'fake.json'),
            model,
            ctx: 32_768,
            reps: 3,
            parity: false,
            out,
            workloads: ['prefill-cold-12k'],
          },
          command: ['memfit', 'bench'],
        },
        { ...matrixFakes(out), home: dir, warn: () => undefined, openEngine },
      );
      const record = result.records[0];
      if (record === undefined) throw new Error('no record');
      expect(record.engine.servedModel).toBe('/elsewhere/b.gguf');
      expect(served(record)).toEqual([`${REASON}/elsewhere/b.gguf`]);
    },
    TIMEOUT_MS,
  );

  it(
    'AC4: digest and configuration do not depend on the facts or on the served name',
    async () => {
      const facts = await recordOf(bench({}));
      const bare = await recordOf(
        bench(
          {},
          {
            describeModel: async (path) => {
              const { file, sha256, sizeBytes } = await describeModel(path);
              return { file, sha256, sizeBytes, quant: 'Q4_K_M', arch: 'unknown' };
            },
            servedModel: () => Promise.resolve('org/some-model'),
          },
        ),
      );
      expect(bare.record.model.estimate).toBeUndefined();
      expect(facts.record.model.sha256).toBe(await fileSha256(model));
      expect(bare.record.model.sha256).toBe(facts.record.model.sha256);
      expect(facts.record.configuration?.id).toBeDefined();
      expect(bare.record.configuration?.id).toBe(facts.record.configuration?.id);
    },
    TIMEOUT_MS,
  );

  it(
    'asks once per launch, before the first request, outside every timing',
    async () => {
      let ticks = 0;
      const asked: { base: string; ticks: number }[] = [];
      const { record } = await recordOf(
        bench(
          {},
          {
            now: () => ++ticks,
            servedModel: async (base, path, signal) => {
              asked.push({ base, ticks });
              const name = await askServedModel(base, path, signal);
              // A slow answer: had a timing included it, it would be this long.
              ticks += 1_000_000;
              return name;
            },
          },
        ),
      );
      expect(asked).toHaveLength(1);
      expect(asked[0]?.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
      expect(record.timing.engineStartMs).toBeLessThan(1_000_000);
      expect(record.timing.workloadMs).toBeLessThan(1_000_000);
    },
    TIMEOUT_MS,
  );

  it(
    'a failure document has the facts, the served name and the reason',
    async () => {
      const other = join(dir, 'models', 'other.gguf');
      const { out, result } = await bench(
        {
          servedModel: other,
          dieAfterTokens: 20,
          dieWith: 'SIGKILL',
        },
        {},
        { cache: 'warm' },
      );
      expect(result.records).toEqual([]);
      const files = await readdir(join(out, 'failures'));
      const text = await readFile(join(out, 'failures', files[0] ?? ''), 'utf8');
      const document = benchFailureSchema.parse(JSON.parse(text));
      expect(document.model).toMatchObject({ quant: 'F16', arch: 'llama', experts: null });
      expect(document.model.estimate?.ctx).toBe(32_768);
      // The sizing pass comes first and is not asked, so an end there names no model.
      if (document.phase === 'measure') {
        expect(document.engine.servedModel).toBe('~/models/other.gguf');
        expect(document.reasons).toContain(`${REASON}~/models/other.gguf`);
      } else expect(document.engine.servedModel).toBeUndefined();
      expect(text).not.toContain(dir);
    },
    TIMEOUT_MS,
  );
});
