import { describe, expect, it } from 'vitest';
import { buildPrompt, WORKLOADS } from '../index.ts';
import { CODE } from './code.ts';
import { CORPUS, CORPUS_SHA256 } from './index.ts';
import { PROSE } from './prose.ts';

const wordCount = (text: string): number => text.split(/\s+/).filter((word) => word !== '').length;
const total = (passages: readonly string[]): number =>
  passages.reduce((sum, passage) => sum + wordCount(passage), 0);
/** The passages of a prompt; a passage may hold blank lines, so look each one up. */
const order = (prompt: string): number[] =>
  CORPUS.map((passage, i) => ({ i, at: prompt.indexOf(passage) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ i }) => i);

describe('prompt corpus', () => {
  it('holds at least 6,000 words, about half of them code', () => {
    expect(PROSE).toHaveLength(CODE.length);
    expect(new Set(CORPUS).size).toBe(PROSE.length + CODE.length);
    expect(total(CORPUS)).toBeGreaterThanOrEqual(6000);
    const codeShare = total(CODE) / total(CORPUS);
    expect(codeShare).toBeGreaterThan(0.45);
    expect(codeShare).toBeLessThan(0.55);
  });

  it('is pinned by its digest: a changed text makes records incomparable', () => {
    expect(CORPUS_SHA256).toBe('d500e84865bd7134bd6b678816b15f7b53fe0ef1da58b9e202d0a984b60ed6ad');
  });

  it('AC1: a prompt has exactly the words asked for and is the same every time', () => {
    const lengths = [...Array(600).keys()].map((i) => i + 1);
    for (const words of [...lengths, 1024, 6000, total(CORPUS), total(CORPUS) + 4, 8000, 26_000]) {
      const prompt = buildPrompt('decode-8k-r1', words);
      expect(prompt.split(/\s+/), `${words} words`).toHaveLength(words);
      expect(buildPrompt('decode-8k-r1', words)).toBe(prompt);
    }
  });

  it('AC1: two labels differ from the first word on, and order the passages differently', () => {
    const labels = Object.keys(WORKLOADS).flatMap((name) => [
      `${name}-warmup`,
      `${name}-size`,
      ...[1, 2, 3, 4, 5].map((rep) => `${name}-r${rep}`),
    ]);
    const prompts = labels.map((label) => buildPrompt(label, 6000));
    expect(prompts.map((prompt) => prompt.split(' ')[0])).toEqual(labels);
    expect(new Set(prompts.map((prompt) => prompt.split('\n')[0])).size).toBe(labels.length);
    expect(new Set(prompts.map((prompt) => order(prompt).join())).size).toBe(labels.length);
  });

  it('uses the same passages for every label of one length, whole except the last', () => {
    const [a, b] = ['decode-8k-r1', 'decode-8k-r2'].map((label) => buildPrompt(label, 6000));
    const sorted = (prompt: string): number[] => order(prompt).sort((x, y) => x - y);
    expect(sorted(a as string)).toEqual(sorted(b as string));
    expect(order(a as string).length).toBeGreaterThan(20);
    expect(a?.length).toBe(b?.length);
  });
});
