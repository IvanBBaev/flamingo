import { memorySeriesSchema, type MemorySeries } from '@memfit/contracts';
import { describe, expect, it } from 'vitest';
import { mergeSeries } from '../src/index.ts';

type Quality = NonNullable<MemorySeries['quality']>;

function quality(part: Partial<Quality> = {}): Quality {
  return {
    requestedHz: 2,
    maxGapMs: 500,
    missingSamples: 0,
    polls: 10,
    residentPolls: 10,
    residentHz: 2,
    residentMaxGapMs: 500,
    ballastVerified: true,
    ...part,
  };
}

function sample(tMs: number): MemorySeries['samples'][number] {
  return {
    tMs,
    footprintBytes: 1,
    modelResidentBytes: 1,
    swapUsedBytes: 0,
    compressedBytes: 0,
    pressure: 'normal',
  };
}

function launch(part: Partial<MemorySeries> = {}, offsetMs = 0) {
  const series: MemorySeries = {
    source: 'footprint',
    hz: 2,
    samples: [],
    peakCp6Bytes: 100,
    residency: 'vmtouch',
    treeChanges: 0,
    startupCovered: true,
    quality: quality(),
    ...part,
  };
  return { series, offsetMs };
}

describe('mergeSeries', () => {
  it('returns a single launch unchanged', () => {
    const only = launch({ samples: [sample(0), sample(500)], treeChanges: 1 });
    expect(mergeSeries([only])).toEqual(only.series);
  });

  it('takes the lowest rate and the highest peak', () => {
    const merged = mergeSeries([
      launch({ hz: 2, peakCp6Bytes: 100 }),
      launch({ hz: 1.5, peakCp6Bytes: 300 }),
      launch({ hz: 1.8, peakCp6Bytes: 200 }),
    ]);
    expect(merged.hz).toBe(1.5);
    expect(merged.peakCp6Bytes).toBe(300);
  });

  it('takes the longest gaps, the lowest residency rate and the sum of the counts', () => {
    const merged = mergeSeries([
      launch({ quality: quality({ maxGapMs: 700, residentMaxGapMs: 600, missingSamples: 1 }) }),
      launch({ quality: quality({ maxGapMs: 900, residentHz: 1, polls: 5, residentPolls: 4 }) }),
    ]);
    expect(merged.quality).toEqual({
      requestedHz: 2,
      maxGapMs: 900,
      missingSamples: 1,
      polls: 15,
      residentPolls: 14,
      residentHz: 1,
      residentMaxGapMs: 600,
      ballastVerified: true,
    });
  });

  it('drops the residency rate when one launch has none', () => {
    const { residentHz: _hz, residentMaxGapMs: _gap, ...without } = quality();
    const merged = mergeSeries([launch(), launch({ quality: without }), launch()]);
    expect(merged.quality).not.toHaveProperty('residentHz');
    expect(merged.quality).not.toHaveProperty('residentMaxGapMs');
    expect(merged.quality?.polls).toBe(30);
  });

  it('has no quality when any launch has none', () => {
    const { quality: _quality, ...series } = launch().series;
    const without = { series, offsetMs: 0 };
    expect(mergeSeries([launch(), without, launch()])).not.toHaveProperty('quality');
    expect(mergeSeries([without, launch()])).not.toHaveProperty('quality');
  });

  it.each([
    [[true, null], null],
    [[true, null, false], false],
    [[false, null], false],
    [[null, true], null],
  ] as const)('merges ballastVerified %j to %j', (values, expected) => {
    const merged = mergeSeries(
      values.map((ballastVerified) => launch({ quality: quality({ ballastVerified }) })),
    );
    expect(merged.quality?.ballastVerified).toBe(expected);
  });

  it('shifts the samples of each launch by its offset and leaves the input alone', () => {
    const second = launch({ samples: [sample(0), sample(500)] }, 10_000);
    const merged = mergeSeries([launch({ samples: [sample(0), sample(400)] }), second]);
    expect(merged.samples.map(({ tMs }) => tMs)).toEqual([0, 400, 10_000, 10_500]);
    expect(second.series.samples.map(({ tMs }) => tMs)).toEqual([0, 500]);
  });

  it('keeps the weaker source and unknown residency, whichever launch has them', () => {
    const weak = launch({ source: 'rss-proxy', residency: 'unknown' });
    for (const launches of [
      [launch(), weak, launch()],
      [weak, launch()],
    ]) {
      const merged = mergeSeries(launches);
      expect(merged.source).toBe('rss-proxy');
      expect(merged.residency).toBe('unknown');
    }
  });

  it('adds tree changes and covers the start only if every launch did', () => {
    const merged = mergeSeries([
      launch({ treeChanges: 1 }),
      launch({ treeChanges: 2, startupCovered: false }),
    ]);
    expect(merged.treeChanges).toBe(3);
    expect(merged.startupCovered).toBe(false);
  });

  it('P0-48 AC3: keeps the largest peaks, each from its own launch', () => {
    const merged = mergeSeries([
      launch({ sampledPeakBytes: 90, kernelPeakBytes: 100 }),
      launch({ sampledPeakBytes: 80, kernelPeakBytes: 300 }),
      launch({ sampledPeakBytes: 95, kernelPeakBytes: 200 }),
    ]);
    expect(merged.sampledPeakBytes).toBe(95);
    expect(merged.kernelPeakBytes).toBe(300);
    expect(merged.peakCp6Bytes).toBe(100);
    expect(memorySeriesSchema.parse(merged)).toEqual(merged);
  });

  it('P0-48: has no peak when one launch has none, whichever it is', () => {
    const full = launch({ sampledPeakBytes: 90, kernelPeakBytes: 100 });
    for (const launches of [
      [full, launch()],
      [launch(), full],
    ]) {
      const merged = mergeSeries(launches);
      expect(merged).not.toHaveProperty('sampledPeakBytes');
      expect(merged).not.toHaveProperty('kernelPeakBytes');
    }
  });

  it('P0-48: keeps the notes of every launch once, at most 20', () => {
    expect(mergeSeries([launch(), launch()])).not.toHaveProperty('notes');
    expect(
      mergeSeries([launch({ notes: ['a', 'b'] }), launch(), launch({ notes: ['b', 'c'] })]).notes,
    ).toEqual(['a', 'b', 'c']);
    const many = (tag: string) => Array.from({ length: 15 }, (_, i) => `${tag}${i}`);
    const merged = mergeSeries([launch({ notes: many('a') }), launch({ notes: many('b') })]);
    expect(merged.notes).toEqual([...many('a'), ...many('b')].slice(0, 20));
  });

  it('P0-49: adds the paging, keeps the lowest free and the largest purgeable memory', () => {
    const paging = { pageIns: 1, pageOuts: 2, swapIns: 3, swapOuts: 4 };
    const first = launch({ paging, minFreeBytes: 50, treePurgeablePeakBytes: 7 });
    const merged = mergeSeries([
      first,
      launch({
        paging: { pageIns: 10, pageOuts: 20, swapIns: 30, swapOuts: 40 },
        minFreeBytes: 40,
        treePurgeablePeakBytes: 9,
      }),
      launch({ paging, minFreeBytes: 60, treePurgeablePeakBytes: 0 }),
    ]);
    expect(merged.paging).toEqual({ pageIns: 12, pageOuts: 24, swapIns: 36, swapOuts: 48 });
    expect(merged.minFreeBytes).toBe(40);
    expect(merged.treePurgeablePeakBytes).toBe(9);
    expect(merged.peakCp6Bytes).toBe(100);
    expect(first.series.paging).toEqual(paging);
    expect(memorySeriesSchema.parse(merged)).toEqual(merged);
  });

  it('P0-49: has none of the three when one launch has none, whichever it is', () => {
    const paging = { pageIns: 1, pageOuts: 2, swapIns: 3, swapOuts: 4 };
    const full = launch({ paging, minFreeBytes: 50, treePurgeablePeakBytes: 7 });
    for (const launches of [
      [full, launch()],
      [launch(), full],
    ]) {
      const merged = mergeSeries(launches);
      expect(merged).not.toHaveProperty('paging');
      expect(merged).not.toHaveProperty('minFreeBytes');
      expect(merged).not.toHaveProperty('treePurgeablePeakBytes');
    }
  });

  it('refuses an empty list', () => {
    expect(() => mergeSeries([])).toThrow('at least one launch');
  });
});
