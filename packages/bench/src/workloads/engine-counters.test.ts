import { availableParallelism, loadavg } from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { requestEvidenceSchema, type RequestEvidence } from '@memfit/contracts';
import {
  startFakeEngine,
  type FakeEngineHandle,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import type { ChatResult } from '../client/index.ts';
import {
  answerEvidence,
  requestEvidence,
  runWorkload,
  TEMPLATE_RESERVE_TOKENS,
  WORKLOADS,
  type WorkloadRun,
  type WorkloadSpec,
} from './index.ts';

const engines: FakeEngineHandle[] = [];
afterAll(() => Promise.all(engines.map((engine) => engine.stop())));

async function run(
  options: FakeEngineOptions,
  spec: WorkloadSpec = WORKLOADS['prefill-cold-12k'],
  offset = 0,
): Promise<WorkloadRun> {
  const engine = await startFakeEngine({ decodeRate: 50_000, prefillRate: 1_000_000, ...options });
  engines.push(engine);
  return runWorkload(spec, { apiBase: `${engine.url}/v1`, reps: 2, offset });
}

/** The evidence as a record keeps it. */
function evidence(...runs: WorkloadRun[]): RequestEvidence {
  return requestEvidenceSchema.parse(requestEvidence(runs, undefined));
}

function result(partial: Partial<ChatResult>): ChatResult {
  return {
    ttftMs: 1000,
    totalMs: 2000,
    firstAnswerMs: 1000,
    tokenTimesMs: [1000, 1500, 2000],
    reasoningEvents: 0,
    text: '',
    promptTokens: 1000,
    cachedTokens: null,
    engine: { promptN: null, predictedN: null, promptPerSecond: null, predictedPerSecond: null },
    completionTokens: 3,
    truncated: false,
    finishReason: 'length',
    logprobs: null,
    ...partial,
  };
}

describe('prompt-cache reuse', () => {
  it('AC1: ends the workload with the request and the count', async () => {
    await expect(run({ cachedTokens: 3000 }, WORKLOADS['prefill-cold-12k'], 4)).rejects.toThrow(
      'prefill-cold-12k: request prefill-cold-12k-r5 reused 3000 cached prompt tokens, ' +
        "at most 64 allowed; turn off the engine's prompt cache",
    );
  });

  it('AC2: records a count within the template reserve, and rejects one more', async () => {
    const within = await run({ cachedTokens: TEMPLATE_RESERVE_TOKENS });
    expect(evidence(within).cachedTokensMax).toBe(TEMPLATE_RESERVE_TOKENS);
    await expect(run({ cachedTokens: TEMPLATE_RESERVE_TOKENS + 1 })).rejects.toThrow(/reused 65/);
  });

  it('finds no shared prefix between the prompts of a workload', async () => {
    expect(evidence(await run({ cachedTokens: 'prefix' })).cachedTokensMax).toBe(0);
  });

  it.each(['prefill-cold-4k', 'prefill-cold-16k', 'ttft-warm-8k', 'ttft-warm-32k'] as const)(
    'P0-43: applies the same limit to %s, and finds no shared prefix',
    async (name) => {
      const within = await run({ cachedTokens: TEMPLATE_RESERVE_TOKENS }, WORKLOADS[name]);
      expect(evidence(within).cachedTokensMax).toBe(TEMPLATE_RESERVE_TOKENS);
      await expect(
        run({ cachedTokens: TEMPLATE_RESERVE_TOKENS + 1 }, WORKLOADS[name]),
      ).rejects.toThrow(`${name}: request ${name}-r1 reused 65 cached prompt tokens`);
      const shared = await run({ cachedTokens: 'prefix' }, WORKLOADS[name]);
      expect(evidence(shared).cachedTokensMax).toBe(0);
    },
  );

  it('AC3: says so when the engine reports no counters', async () => {
    expect(evidence(await run({}))).toMatchObject({
      cachedTokensMax: null,
      engineDecode: null,
      enginePrefill: null,
    });
  });
});

describe('engine rates', () => {
  // Both sides time the same tokens over about a second, so only the delivery delay of the
  // first and last event separates them. A loaded host may delay those more.
  it(
    'AC4: records timings skewed by 20 % as that difference',
    { retry: 4, timeout: 60_000 },
    async () => {
      const spec = { ...WORKLOADS.sustained, fixedWords: 1000, maxTokens: 101 };
      const skewed = await run({ engineTimings: 1.2, decodeRate: 100, prefillRate: 1000 }, spec);
      const { engineDecode, enginePrefill } = evidence(skewed);
      const loaded = (loadavg()[0] ?? 0) > availableParallelism();
      const tolerance = loaded ? 10 : 1;
      for (const rate of [engineDecode, enginePrefill]) {
        expect(Math.abs((rate?.maxDiffPct ?? NaN) - 20)).toBeLessThan(tolerance);
        expect(rate?.medianTps).toBeGreaterThan(0);
      }
    },
  );

  it('AC4: compares each rate with our clock for the same tokens', () => {
    // Ours: 2 tokens in 1 s, and 950 evaluated prompt tokens in 1 s.
    const engine = { promptN: 950, predictedN: 3, promptPerSecond: 1140, predictedPerSecond: 1.6 };
    const answer = answerEvidence(result({ cachedTokens: 50, engine }));
    expect(answer.enginePrefill?.diffPct).toBeCloseTo(20, 9);
    expect(answer.engineDecode?.diffPct).toBeCloseTo(-20, 9);
  });

  it('keeps no decode rate for a single token, and no difference without our rate', () => {
    const engine = { promptN: 9, predictedN: 1, promptPerSecond: 9, predictedPerSecond: 1e6 };
    expect(
      answerEvidence(result({ tokenTimesMs: [1000], promptTokens: null, engine })),
    ).toMatchObject({ engineDecode: null, enginePrefill: { tps: 9, diffPct: null } });
  });

  it('summarises all runs: median rate, signed difference of largest size', async () => {
    const base = await run({});
    const answers = [
      [10, 4],
      [30, -9],
      [20, null],
    ].map(([tps, diffPct]) => ({
      ...answerEvidence(result({})),
      engineDecode: { tps: tps as number, diffPct: diffPct as number | null },
    }));
    const runs = [
      { ...base, answers: answers.slice(0, 1) },
      { ...base, answers: answers.slice(1) },
    ];
    expect(evidence(...runs)).toMatchObject({
      engineDecode: { medianTps: 20, maxDiffPct: -9 },
      enginePrefill: null,
    });
  });
});
