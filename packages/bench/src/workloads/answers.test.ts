import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { benchRecordSchema, type HostReport } from '@memfit/contracts';
import {
  fakeEngineArgs,
  FAKE_ENGINE_BIN,
  startFakeEngine,
  type FakeEngineHandle,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import { fakeBallastTools, refusingRun } from '../phases/cache/fakes.ts';
import { createCachePhase } from '../phases/cache/index.ts';
import { createParityPhase, PARITY_MAX_TOKENS } from '../phases/parity/index.ts';
import type { ParityContext, ParityOutcome } from '../phases/parity/index.ts';
import { defaultCollaborators, runBench } from '../runner/index.ts';
import { fakeSampler } from '../sampling/index.ts';
import { CORPUS_SHA256 } from './corpus/index.ts';
import {
  promptTarget,
  requestEvidence,
  runWorkload,
  WORKLOADS,
  type WorkloadRun,
} from './index.ts';

const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: 24 * 2 ** 30,
  wireLimitBytes: 18 * 2 ** 30,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 200 * 2 ** 30,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};
const FAST = { decodeRate: 50_000, prefillRate: 1_000_000 } as const;
const DECODE = 1000;
const PREFILL = 50_000;
const REASONING = 100;
/** An engine that reports no counters of its own. */
const SILENT = { cachedTokens: null, engineDecode: null, enginePrefill: null } as const;

let dir = '';
let model = '';
const engines: FakeEngineHandle[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-answers-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await Promise.all(engines.map((engine) => engine.stop()));
  await rm(dir, { recursive: true, force: true });
});

/** FakeEngine inside this process. */
async function engine(options: FakeEngineOptions): Promise<FakeEngineHandle> {
  const handle = await startFakeEngine({ ...FAST, ...options });
  engines.push(handle);
  return handle;
}

/** One short decode run: the checks do not depend on the prompt length. */
async function shortRun(options: FakeEngineOptions): Promise<WorkloadRun> {
  const handle = await engine(options);
  const spec = { ...WORKLOADS['decode-8k'], promptWords: 20, maxTokens: 8 };
  return runWorkload(spec, { apiBase: `${handle.url}/v1`, reps: 2, cache: 'warm' });
}

/** Within 5 % on a quiet host; on a loaded one only a gross error counts (runner.test.ts). */
function offTarget(measured: number, target: number): boolean {
  const loaded = (loadavg()[0] ?? 0) > availableParallelism();
  return loaded
    ? !(measured > target / 3 && measured < target * 3)
    : !(Math.abs(measured - target) / target < 0.05);
}

describe('reasoning tokens and answer checks', () => {
  // A timing assertion against real timers, with the retries of the runner's own rate test.
  it(
    'AC1: decode-8k completes on a reasoning stream and the record carries the counts',
    { retry: 2, timeout: 60_000 },
    async () => {
      const options = { decodeRate: DECODE, prefillRate: PREFILL, reasoningTokens: REASONING };
      const run = await runBench(
        {
          flags: {
            recipe: join(dir, 'fake.json'),
            model,
            ctx: 32768,
            reps: 3,
            parity: false,
            out: join(dir, 'out'),
            workloads: ['decode-8k'],
          },
          command: ['memfit', 'bench'],
        },
        {
          ...defaultCollaborators(),
          openEngine: () =>
            Promise.resolve({
              recipeId: 'fake-engine',
              version: '0.0.0-fake',
              basePath: '/v1',
              logprobs: true,
              async launch(values) {
                const engineOptions = { ...options, ctx: values.ctx };
                const handle = await startFakeEngine(engineOptions, { spawn });
                return {
                  baseUrl: handle.url,
                  pid: handle.pid,
                  argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(engineOptions)],
                  stop: () => handle.stop(),
                };
              },
            }),
          probeHost: () => Promise.resolve(HOST),
          probeThermal: () => Promise.resolve('nominal'),
          loadAvg1: () => 0,
          sampler: fakeSampler,
          home: dir,
          lockPath: join(dir, 'bench.lock'),
          warn: () => undefined,
          cache: createCachePhase({ run: refusingRun, ballast: () => fakeBallastTools() }),
        },
      );
      expect(run.skipped).toEqual([]);
      const record = run.records[0];
      if (record === undefined) throw new Error('no record');
      expect(benchRecordSchema.safeParse(record).success).toBe(true);
      expect(offTarget(record.results.median, DECODE), `median ${record.results.median}`).toBe(
        false,
      );
      expect(record.requests?.reasoningEvents).toEqual({ min: REASONING, max: REASONING });
      // P0-42, AC3: the corpus digest and the sizing values survive the trip through JSON.
      expect(benchRecordSchema.parse(JSON.parse(JSON.stringify(record)))).toEqual(record);
      expect(record.requests?.corpusSha256).toBe(CORPUS_SHA256);
      expect(record.requests?.tokensPerWord).toBeGreaterThan(0);
      expect(record.requests?.templateTokens).toBeGreaterThanOrEqual(0);
      const { requests: _requests, ...earlier } = record;
      expect(benchRecordSchema.safeParse(earlier).success).toBe(true);
      // A lower bound only: the engine never sends early, a loaded host only delays. The first
      // content event follows the whole prefill and every reasoning token.
      const prefillMs = ((promptTarget(WORKLOADS['decode-8k']) ?? 0) / PREFILL) * 1000;
      const reasoningMs = (REASONING / DECODE) * 1000;
      expect(record.requests?.firstAnswerMedianMs).toBeGreaterThan(
        0.95 * (prefillMs + reasoningMs),
      );
    },
  );

  it('AC2: without reasoning events every answer starts at the first token', async () => {
    const run = await shortRun({});
    expect(run.answers).toEqual(
      run.requests.map(({ ttftMs }) => ({ ...SILENT, reasoningEvents: 0, firstAnswerMs: ttftMs })),
    );
    expect(requestEvidence([run], undefined)?.reasoningEvents).toEqual({ min: 0, max: 0 });
  });

  it('AC3: a truncated prompt ends the workload with its cause', async () => {
    await expect(shortRun({ truncatedPrompt: true })).rejects.toThrow(
      'decode-8k: the engine truncated the prompt',
    );
  });

  it('AC3: an empty answer ends the workload with its cause', async () => {
    await expect(shortRun({ emptyAnswer: true })).rejects.toThrow(
      /the answer has no generated token/,
    );
  });

  it('summarises all runs, and has no first answer when none was reached', async () => {
    const run = await shortRun({ reasoningTokens: 8 });
    expect(requestEvidence([run], undefined)).toMatchObject({
      reasoningEvents: { min: 8, max: 8 },
      firstAnswerMedianMs: null,
    });
    const answers = [
      { ...SILENT, reasoningEvents: 3, firstAnswerMs: 30 },
      { ...SILENT, reasoningEvents: 8, firstAnswerMs: null },
      { ...SILENT, reasoningEvents: 5, firstAnswerMs: 50 },
    ];
    expect(
      requestEvidence(
        [
          { ...run, answers: answers.slice(0, 1) },
          { ...run, answers: answers.slice(1) },
        ],
        undefined,
      ),
    ).toMatchObject({ reasoningEvents: { min: 3, max: 8 }, firstAnswerMedianMs: 40 });
  });

  it('records the corpus, and no sizing values without a confirmed size', async () => {
    const run = await shortRun({});
    const unsized = { tokensPerWord: null, templateTokens: null };
    expect(requestEvidence([run], undefined)).toMatchObject({
      corpusSha256: CORPUS_SHA256,
      ...unsized,
    });
    const size = { nominalCtx: 8192, target: 7872, words: 7872, reason: 'no', requests: 0 };
    expect(requestEvidence([run], size)).toMatchObject(unsized);
    const confirmed = { ...size, reason: null, tokensPerWord: 1.6, templateTokens: 21 };
    expect(requestEvidence([run], confirmed)).toMatchObject({
      tokensPerWord: 1.6,
      templateTokens: 21,
    });
  });

  it('AC4: parity on a reasoning stream compares content only', async () => {
    const context = (handle: FakeEngineHandle, state: 'reference' | 'cold'): ParityContext => ({
      flags: { recipe: join(dir, 'fake.json'), model, ctx: 32768, reps: 1, parity: true, out: dir },
      workload: 'decode-8k',
      cacheState: state,
      establishedCacheState: state,
      host: HOST,
      modelPath: model,
      apiBase: `${handle.url}/v1`,
      logprobs: false,
      recipeId: 'fake-engine',
      engineVersion: '0.0.0-fake',
      argv: ['node', 'bin.mjs'],
      modelSha256: 'b'.repeat(64),
    });
    const done = (outcome: ParityOutcome): Extract<ParityOutcome, { status: 'done' }> => {
      if (outcome.status !== 'done') throw new Error(`parity not run: ${outcome.reason}`);
      return outcome;
    };
    const phase = createParityPhase({ storeDir: join(dir, 'parity') });
    const reference = await engine({ seed: 7, reasoningTokens: 24 });
    await done(await phase(context(reference, 'reference'))).onSealed?.('a'.repeat(64));

    const same = done(await phase(context(reference, 'cold')));
    expect(same.report).toMatchObject({ pass: true, agreementTokens: PARITY_MAX_TOKENS - 24 });
    // Token 40 of the stream is token 16 of the content.
    const diverging = await engine({ seed: 7, reasoningTokens: 24, divergeAt: 40 });
    const other = done(await phase(context(diverging, 'cold')));
    expect(other.report).toMatchObject({ pass: false, agreementTokens: 16 });
  });
});
