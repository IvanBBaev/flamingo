import { describe, expect, it } from 'vitest';
import type { ChatResult } from '../client/index.ts';
import {
  buildPrompt,
  DEFAULT_WORKLOADS,
  fitsContext,
  measure,
  promptSha256,
  requestEvidence,
  summarize,
  WORKLOAD_NAMES,
  WORKLOADS,
  workloadPrompts,
} from './index.ts';

function result(partial: Partial<ChatResult>): ChatResult {
  return {
    ttftMs: 100,
    totalMs: 200,
    firstAnswerMs: 100,
    tokenTimesMs: [],
    reasoningEvents: 0,
    text: '',
    promptTokens: null,
    cachedTokens: null,
    engine: { promptN: null, predictedN: null, promptPerSecond: null, predictedPerSecond: null },
    completionTokens: 1,
    truncated: false,
    finishReason: 'length',
    logprobs: null,
    ...partial,
  };
}

describe('workloads', () => {
  it('defines the five Phase 0 workloads and the four that run by name', () => {
    expect(WORKLOAD_NAMES).toEqual([
      'decode-8k',
      'decode-32k',
      'prefill-cold-12k',
      'ttft-warm-16k',
      'sustained',
      'prefill-cold-4k',
      'prefill-cold-16k',
      'ttft-warm-8k',
      'ttft-warm-32k',
    ]);
    for (const name of WORKLOAD_NAMES) expect(WORKLOADS[name].name).toBe(name);
  });

  it('runs the five Phase 0 workloads by default', () => {
    expect(DEFAULT_WORKLOADS).toEqual([
      'decode-8k',
      'decode-32k',
      'prefill-cold-12k',
      'ttft-warm-16k',
      'sustained',
    ]);
  });

  it('collects no request evidence without a measured request', () => {
    expect(requestEvidence([], undefined)).toBeUndefined();
  });

  it('builds deterministic prompts of an exact length', () => {
    const prompt = buildPrompt('decode-8k-r1', 8000);
    expect(prompt.split(/\s+/)).toHaveLength(8000);
    expect(buildPrompt('decode-8k-r1', 8000)).toBe(prompt);
    expect(buildPrompt('decode-8k-r2', 8000)).not.toBe(prompt);
  });

  it('adds a warm-up prompt for warm workloads only', () => {
    const warm = workloadPrompts(WORKLOADS['decode-8k'], 3);
    expect(warm.warmup).not.toBeNull();
    expect(new Set(warm.reps).size).toBe(3);
    expect(workloadPrompts(WORKLOADS['prefill-cold-12k'], 3).warmup).toBeNull();
    expect(workloadPrompts(WORKLOADS['decode-8k'], 3, 'cold').warmup).toBeNull();
    expect(promptSha256(warm)).toBe(promptSha256(workloadPrompts(WORKLOADS['decode-8k'], 3)));
    expect(promptSha256(warm)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('checks the context size', () => {
    expect(fitsContext(WORKLOADS['decode-32k'], 32768)).toBe(true);
    expect(fitsContext(WORKLOADS['decode-32k'], 16384)).toBe(false);
    expect(fitsContext(WORKLOADS['decode-8k'], 16384)).toBe(true);
  });

  it('measures decode, prefill and TTFT', () => {
    const decode = result({ completionTokens: 5, tokenTimesMs: [100, 110, 120, 130, 140] });
    expect(measure({ ...WORKLOADS['decode-8k'], maxTokens: 5 }, decode)).toBe(100);
    expect(
      measure(WORKLOADS['prefill-cold-12k'], result({ promptTokens: 12000, ttftMs: 240 })),
    ).toBe(50_000);
    expect(measure(WORKLOADS['ttft-warm-16k'], result({ ttftMs: 321.5 }))).toBe(321.5);
    expect(() =>
      measure({ ...WORKLOADS.sustained, maxTokens: 1 }, result({ tokenTimesMs: [5] })),
    ).toThrow(/two/);
  });

  it.each([null, 0, -1, 0.5, Infinity])('rejects invalid prefill usage %s', (promptTokens) => {
    expect(() => measure(WORKLOADS['prefill-cold-12k'], result({ promptTokens }))).toThrow(
      /prompt token usage/,
    );
  });

  it.each([null, 2, 257])(
    'rejects incomplete or inconsistent output usage %s',
    (completionTokens) => {
      expect(() =>
        measure(WORKLOADS['decode-8k'], result({ completionTokens, tokenTimesMs: [10, 20] })),
      ).toThrow(/completion tokens/);
    },
  );

  it('rejects merged content events even for full output usage', () => {
    expect(() =>
      measure(WORKLOADS['decode-8k'], result({ completionTokens: 256, tokenTimesMs: [10, 20] })),
    ).toThrow(/event count/);
  });

  it('summarises repetitions', () => {
    expect(summarize([10, 30, 20], 'tok/s')).toEqual({
      median: 20,
      min: 10,
      max: 30,
      spreadPct: 100,
      unit: 'tok/s',
      perRep: [10, 30, 20],
    });
    expect(summarize([1, 2, 3, 4], 'ms').median).toBe(2.5);
    expect(() => summarize([], 'ms')).toThrow();
  });
});
