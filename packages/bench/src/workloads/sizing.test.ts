import { describe, expect, it } from 'vitest';
import { promptTokens, type PromptTokenizer } from '@memfit/engine-fake';
import {
  buildPrompt,
  checkPromptBand,
  fitsContext,
  measuredBand,
  promptTarget,
  WORKLOAD_NAMES,
  WORKLOADS,
} from './index.ts';
import {
  CALIBRATION_LABELS,
  PROMPT_SIZE_UNVERIFIED,
  SIZING,
  sizePrompts,
  type CountPrompt,
} from './sizing.ts';

const SIZED = WORKLOAD_NAMES.filter((name) => name !== 'sustained').map((name) => WORKLOADS[name]);

/** A counter that tokenizes the real prompt the way FakeEngine does, and logs every request. */
function counter(tokenizer: PromptTokenizer, log: string[] = [], ctx = Infinity): CountPrompt {
  return (label, words) => {
    log.push(label);
    const tokens = promptTokens(buildPrompt(label, words), tokenizer);
    return Promise.resolve(tokens + 1 > ctx ? 'failed' : tokens);
  };
}

const LINEAR = { tokenizer: 'words', tokensPerWord: 1.3, templateTokens: 21 } as const;
const IRREGULAR = { tokenizer: 'irregular', tokensPerWord: 1, templateTokens: 21 } as const;

describe('prompt targets', () => {
  it('are the nominal context minus the output budget and the template reserve', () => {
    expect(SIZED.map((spec) => [spec.name, spec.nominalCtx, promptTarget(spec)])).toEqual([
      ['decode-8k', 8192, 7872],
      ['decode-32k', 32768, 32448],
      ['prefill-cold-12k', 12288, 12223],
      ['ttft-warm-16k', 16384, 16319],
      ['prefill-cold-4k', 4096, 4031],
      ['prefill-cold-16k', 16384, 16319],
      ['ttft-warm-8k', 8192, 8127],
      ['ttft-warm-32k', 32768, 32703],
    ]);
    expect(promptTarget(WORKLOADS.sustained)).toBeNull();
  });

  it('fit when the nominal context is at most --ctx; sustained keeps its short prompt', () => {
    expect(fitsContext(WORKLOADS['decode-8k'], 8192)).toBe(true);
    expect(fitsContext(WORKLOADS['decode-8k'], 8191)).toBe(false);
    expect(fitsContext(WORKLOADS['ttft-warm-16k'], 16384)).toBe(true);
    expect(fitsContext(WORKLOADS.sustained, 64 + 1024 + 64)).toBe(true);
    expect(fitsContext(WORKLOADS.sustained, 64 + 1024 + 63)).toBe(false);
  });

  it('reject a measured count outside the 2 % band of a confirmed size only', () => {
    const spec = WORKLOADS['decode-8k'];
    const size = { nominalCtx: 8192, target: 7872, words: 6000, reason: null, requests: 1 };
    expect(measuredBand(7872)).toEqual({ min: 7715, max: 7872 });
    expect(() => checkPromptBand(spec, size, 7715)).not.toThrow();
    expect(() => checkPromptBand(spec, size, 7872)).not.toThrow();
    expect(() => checkPromptBand(spec, size, 7873)).toThrow(/outside 7715\.\.7872/);
    expect(() => checkPromptBand(spec, size, 7714)).toThrow(/outside/);
    expect(() => checkPromptBand(spec, size, null)).toThrow(/unreported/);
    const unverified = { ...size, reason: PROMPT_SIZE_UNVERIFIED };
    expect(() => checkPromptBand(spec, unverified, null)).not.toThrow();
    expect(() => checkPromptBand(spec, undefined, 1)).not.toThrow();
  });
});

describe('sizing pass', () => {
  it('lands every workload inside the band at 1.3 tokens per word and 21 template tokens', async () => {
    const log: string[] = [];
    const sizes = await sizePrompts(SIZED, counter(LINEAR, log));
    expect(log.slice(0, 2)).toEqual([...CALIBRATION_LABELS]);
    for (const spec of SIZED) {
      const size = sizes.get(spec.name)!;
      expect(size.reason).toBeNull();
      expect(size.requests).toBeLessThanOrEqual(SIZING.maxRequests);
      const tokens = promptTokens(buildPrompt(`${spec.name}-r1`, size.words), LINEAR);
      expect(tokens).toBeLessThanOrEqual(size.target);
      expect(tokens).toBeGreaterThanOrEqual(Math.ceil(size.target * 0.99));
    }
    // A straight line is found by the calibration: one confirmation per workload.
    expect(log).toHaveLength(2 + SIZED.length);
  });

  it('AC2: converges for the irregular tokenizer within the request limit', async () => {
    const log: string[] = [];
    const sizes = await sizePrompts(SIZED, counter(IRREGULAR, log, 8192 * 4));
    for (const spec of SIZED) {
      const size = sizes.get(spec.name)!;
      expect(size.reason, spec.name).toBeNull();
      expect(size.requests).toBeGreaterThan(1);
      expect(log.filter((label) => label === `${spec.name}-size`)).toHaveLength(size.requests);
      expect(size.requests).toBeLessThanOrEqual(SIZING.maxRequests);
      const tokens = promptTokens(buildPrompt(`${spec.name}-r3`, size.words), IRREGULAR);
      const band = measuredBand(size.target);
      expect(tokens).toBeGreaterThanOrEqual(band.min);
      expect(tokens).toBeLessThanOrEqual(band.max);
    }
  });

  it('AC2: converges when code has about twice the tokens per word of prose', async () => {
    // Closer to a real tokenizer than FakeEngine: every sign, digit and line break counts.
    const tokensOf = (text: string): number =>
      21 + (text.match(/[A-Za-z]{1,8}|\d|[^\sA-Za-z\d]|\n\s*/g) ?? []).length;
    const sizes = await sizePrompts(SIZED, (label, words) =>
      Promise.resolve(tokensOf(buildPrompt(label, words))),
    );
    for (const spec of SIZED) {
      const size = sizes.get(spec.name)!;
      expect(size.reason, spec.name).toBeNull();
      expect(size.requests).toBeLessThanOrEqual(SIZING.maxRequests);
      for (const rep of ['warmup', 'r1', 'r2', 'r3', 'r12']) {
        const tokens = tokensOf(buildPrompt(`${spec.name}-${rep}`, size.words));
        expect(() => checkPromptBand(spec, size, tokens)).not.toThrow();
      }
      // The template's 21 tokens and those of the label.
      expect(size.templateTokens).toBeGreaterThanOrEqual(21);
      expect(size.templateTokens).toBeLessThan(35);
      expect(size.tokensPerWord).toBeGreaterThan(1.3);
      expect(size.tokensPerWord).toBeLessThan(2.5);
    }
  });

  it('keeps the tokens per word and the template tokens of a confirmed size', async () => {
    const sizes = await sizePrompts(SIZED, counter(LINEAR));
    for (const spec of SIZED) {
      const size = sizes.get(spec.name)!;
      expect(size.tokensPerWord).toBeCloseTo(1.3, 2);
      expect(Math.abs(size.templateTokens! - 21)).toBeLessThan(1);
    }
  });

  it('recovers from a first guess beyond the context (the engine refuses it)', async () => {
    const spec = WORKLOADS['decode-8k'];
    const sizes = await sizePrompts([spec], counter(IRREGULAR, [], 8192));
    expect(sizes.get('decode-8k')?.reason).toBeNull();
  });

  it('gives up after six requests with a reason when no word count fits', async () => {
    // Every confirmation reports a count far from the target: the size cannot be found.
    let calls = 0;
    const count: CountPrompt = (_label, words) => {
      calls += 1;
      return Promise.resolve(calls <= 2 ? words : calls % 2 ? 1 : 10 ** 6);
    };
    const sizes = await sizePrompts([WORKLOADS['decode-8k']], count);
    const size = sizes.get('decode-8k')!;
    expect(size.reason).toBe('prompt size not converged: decode-8k');
    expect(size.requests).toBeLessThanOrEqual(SIZING.maxRequests);
    expect(calls).toBeLessThanOrEqual(2 + SIZING.maxRequests);
  });

  it('falls back to one word per token without a usable count', async () => {
    const log: string[] = [];
    const count: CountPrompt = (label) => {
      log.push(label);
      return Promise.resolve('no-usage');
    };
    const sizes = await sizePrompts(SIZED, count);
    expect(log).toEqual([CALIBRATION_LABELS[0]]);
    for (const spec of SIZED) {
      expect(sizes.get(spec.name)).toEqual({
        nominalCtx: spec.nominalCtx,
        target: promptTarget(spec),
        words: promptTarget(spec),
        reason: PROMPT_SIZE_UNVERIFIED,
        requests: 0,
      });
    }
  });

  it('sends nothing for sustained alone', async () => {
    const log: string[] = [];
    expect((await sizePrompts([WORKLOADS.sustained], counter(LINEAR, log))).size).toBe(0);
    expect(log).toEqual([]);
  });
});
