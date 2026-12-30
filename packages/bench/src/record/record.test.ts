import {
  makeReport,
  reportInputs,
  reportMarkdown,
  compareRecords,
  compareMarkdown,
} from './report.ts';
import { readRecords } from '../runner/dry-run.ts';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  benchRecordSchema,
  verifySeal,
  type HostReport,
  type MemorySeries,
} from '@memfit/contracts';
import {
  buildRecord,
  deriveLabels,
  describeModel,
  invalidValidity,
  redactHome,
  redactHomeDeep,
  writeRecord,
  type RecordInput,
} from './index.ts';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** HostReport as in data-contracts §3.5. */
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

/** MemorySeries as in data-contracts §3.1. */
const MEMORY: MemorySeries = {
  source: 'rss-proxy',
  residency: 'unknown',
  hz: 0,
  samples: [],
  peakCp6Bytes: 0,
};

function input(createdAt: string): RecordInput {
  return {
    createdAt,
    command: ['memfit', 'bench', '--recipe', 'recipes/fake.json'],
    host: HOST,
    engine: { recipeId: 'fake', version: '0.0.0', argv: ['node', 'bin.mjs'] },
    model: {
      file: 'm-Q4_K_M.gguf',
      sha256: 'a'.repeat(64),
      sizeBytes: 4,
      quant: 'Q4_K_M',
      arch: 'unknown',
    },
    workload: { name: 'decode-8k', promptSha256: 'b'.repeat(64), maxTokens: 256, repetitions: 3 },
    cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
    enforcement: { mode: 'unenforced', freeBytes: 1024 },
    results: { median: 50, min: 49, max: 51, spreadPct: 4, unit: 'tok/s', perRep: [49, 50, 51] },
    timing: { engineStartMs: 42, workloadMs: 100 },
    memory: MEMORY,
    validity: invalidValidity(['validity: not run'], {
      acPower: true,
      thermal: 'nominal',
      freeBytes: 1024,
      swapStartBytes: 0,
      settleMs: 0,
      loadAvg1: 1.5,
    }),
    labels: deriveLabels({ mode: 'unenforced', freeBytes: 1024 }, MEMORY, HOST),
  };
}

describe('record', () => {
  it('redacts the home directory', () => {
    expect(redactHome('/Users/a/models/m.gguf', '/Users/a')).toBe('~/models/m.gguf');
    expect(redactHome('--model=/Users/a/m', '/Users/a')).toBe('--model=~/m');
    expect(redactHome('/x', '/')).toBe('/x');
    expect(redactHome('/Users/a', '/Users/a')).toBe('~');
    expect(redactHome('PATH=/Users/a/bin:/Users/a', '/Users/a')).toBe('PATH=~/bin:~');
  });

  it('P0-34 AC3: a directory that only starts with the home path is not changed', () => {
    for (const path of ['/Users/ab/m', '/Users/a-b/m', '/Users/a_b', '/Users/a1', '/Users/aя'])
      expect(redactHome(path, '/Users/a')).toBe(path);
    expect(redactHome('/Users/ab /Users/a/m', '/Users/a')).toBe('/Users/ab ~/m');
  });

  it('P0-34: redacts every string of a JSON value and changes nothing else', () => {
    const value = { a: ['/h/x', 1, null, { b: '/h' }], c: true, d: undefined };
    expect(redactHomeDeep(value, '/h')).toEqual({ a: ['~/x', 1, null, { b: '~' }], c: true });
    expect(value.a[0]).toBe('/h/x');
  });

  it('derives labels in contract order', () => {
    expect(deriveLabels({ mode: 'unenforced', freeBytes: 1 }, MEMORY, HOST)).toEqual([
      'unenforced',
      'rss-proxy',
      'residency-unknown',
      'phase0',
    ]);
    expect(
      deriveLabels(
        { mode: 'enforced', capBytes: 1, ballastBytes: 1, wiredVerified: true },
        { ...MEMORY, source: 'footprint', residency: 'vmtouch' },
        HOST,
      ),
    ).toEqual(['enforced', 'phase0']);
  });

  it('P0-70 AC3: only a verified 16 GB cap on a larger Mac is labelled simulated-16GB', () => {
    const labels = (capGb: number, memGb: number, wiredVerified = true) =>
      deriveLabels(
        { mode: 'enforced', capBytes: capGb * 2 ** 30, ballastBytes: 1, wiredVerified },
        { ...MEMORY, source: 'footprint', residency: 'vmtouch' },
        { memBytes: memGb * 2 ** 30 },
      );
    expect(labels(16, 24)).toEqual(['enforced', 'simulated-16GB', 'phase0']);
    expect(labels(16, 64)).toContain('simulated-16GB');
    expect(labels(16, 16)).toEqual(['enforced', 'phase0']);
    expect(labels(12, 24)).toEqual(['enforced', 'phase0']);
    expect(labels(20, 64)).toEqual(['enforced', 'phase0']);
    expect(labels(16, 24, false)).not.toContain('simulated-16GB');
    expect(
      deriveLabels(
        { mode: 'unenforced', freeBytes: 1, requestedBytes: 16 * 2 ** 30, reason: 'no ballast' },
        MEMORY,
        { memBytes: 24 * 2 ** 30 },
      ),
    ).not.toContain('simulated-16GB');
  });

  it('seals a valid record whose id ignores createdAt and whose hash does not', () => {
    const first = buildRecord(input('2026-12-01T10:00:00.000Z'));
    const second = buildRecord(input('2026-12-02T11:30:00.000Z'));
    expect(benchRecordSchema.safeParse(first).success).toBe(true);
    expect(second.id).toBe(first.id);
    expect(second.hash).not.toBe(first.hash);
    expect(verifySeal(first, { omit: ['createdAt'] })).toEqual({ idOk: true, hashOk: true });
  });

  it('rejects unknown fields', () => {
    const record = buildRecord(input('2026-12-01T10:00:00.000Z'));
    expect(benchRecordSchema.safeParse({ ...record, extra: 1 }).success).toBe(false);
  });

  it('describes a model file and writes a record', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'memfit-record-'));
    dirs.push(dir);
    const path = join(dir, 'tiny-Q8_0.gguf');
    await writeFile(path, 'abc');
    expect(await describeModel(path)).toEqual({
      file: 'tiny-Q8_0.gguf',
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      sizeBytes: 3,
      // Not a GGUF file: the name is not taken for a fact.
      quant: 'unknown',
      arch: 'unknown',
    });
    const record = buildRecord(input('2026-12-01T10:00:00.000Z'));
    const written = await writeRecord(join(dir, 'out'), record);
    expect(written.endsWith(`${record.id}.json`)).toBe(true);
    expect(JSON.parse(await readFile(written, 'utf8'))).toEqual(record);
  });
});

it('orders sealed timing records by timestamp and ignores tampered results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-history-'));
  dirs.push(dir);
  const older = buildRecord(input('2026-12-01T10:00:00.000Z'));
  const newer = buildRecord({
    ...input('2026-12-02T10:00:00.000Z'),
    timing: { engineStartMs: 12, workloadMs: 27 },
  });
  await writeRecord(dir, newer);
  await writeRecord(dir, older);
  await writeFile(join(dir, '.interrupted.tmp'), '{');
  await writeFile(
    join(dir, 'tampered.json'),
    JSON.stringify({ ...newer, timing: { engineStartMs: 0, workloadMs: 0 } }),
  );
  expect(await readRecords(dir)).toEqual([newer, older]);
});

describe('benchmark reporting', () => {
  const base = input('2026-12-01T10:00:00.000Z');
  const good: RecordInput = {
    ...base,
    validity: {
      ...base.validity,
      status: 'valid',
      reasons: [],
      inRun: { thermalWorst: 'nominal', thermalSamples: 1 },
    },
    memory: {
      ...base.memory,
      source: 'footprint',
      residency: 'vmtouch',
      hz: 10,
      startupCovered: true,
      treeChanges: 0,
      quality: {
        requestedHz: 10,
        maxGapMs: 100,
        missingSamples: 0,
        polls: 2,
        residentPolls: 2,
        residentHz: 10,
        residentMaxGapMs: 100,
        ballastVerified: true,
      },
      samples: [
        {
          tMs: 0,
          footprintBytes: 7 * 2 ** 30,
          modelResidentBytes: 0,
          swapUsedBytes: 0,
          compressedBytes: 0,
          pressure: 'normal',
        },
        {
          tMs: 100,
          footprintBytes: 1234,
          modelResidentBytes: 0,
          swapUsedBytes: 0,
          compressedBytes: 0,
          pressure: 'normal',
        },
      ],
      peakCp6Bytes: 7 * 2 ** 30,
    },
    enforcement: {
      mode: 'enforced',
      capBytes: 8 * 2 ** 30,
      ballastBytes: 1024,
      wiredVerified: true,
    },
    labels: ['phase0', 'enforced'],
  };
  const first = buildRecord(good);
  const second = buildRecord({
    ...good,
    results: { ...good.results, median: 54, min: 53, max: 55, perRep: [53, 54, 55] },
  });
  it('verifies seals before reporting and rejects tampered records', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'memfit-report-'));
    dirs.push(dir);
    const a = await writeRecord(dir, first);
    const b = await writeRecord(dir, second);
    expect(await reportInputs([a, b])).toEqual(await reportInputs([dir]));
    expect(await reportInputs([b, a])).toEqual(await reportInputs([dir]));
    await writeFile(a, JSON.stringify({ ...first, results: second.results }));
    await expect(reportInputs([dir])).rejects.toThrow('hash mismatch');
  });
  it('keeps INVALID rows separate and produces stable Markdown and JSON', () => {
    const invalid = buildRecord({
      ...base,
      validity: { ...base.validity, reasons: ['bad | reason\nnext'] },
    });
    const a = makeReport([first, second, invalid], true);
    const b = makeReport([invalid, second, first], true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.valid).toHaveLength(2);
    expect(a.invalid.map((r) => r.id)).toEqual([invalid.id.slice(0, 12)]);
    const markdown = reportMarkdown(a);
    expect(markdown).toBe(reportMarkdown(b));
    expect(markdown.split('## INVALID')[0]).not.toContain(invalid.id.slice(0, 12));
    expect(markdown).toContain('bad &#124; reason next');
  });
  it('compares 8% at two tolerances and refuses mismatched contexts, budgets and empty pairs', () => {
    const result = compareRecords([first], [second]);
    expect(result.pass).toBe(true);
    expect(result.pairs[0]?.pairedDelta).toMatchObject({
      median: 4,
      mad: 0,
      variance: 0,
      median95: null,
    });
    expect(makeReport([first, second, first]).runs[0]).toMatchObject({
      n: 2,
      variance: 8,
      median: 52,
    });
    expect(makeReport([first, buildRecord(base)]).failureRate).toBe(0.5);
    expect(compareMarkdown(result)).toContain('8.00');
    expect(compareRecords([first], [second], 5).pass).toBe(false);
    expect(
      compareRecords([first], [buildRecord({ ...good, command: [...base.command, '--ctx=16384'] })])
        .pass,
    ).toBe(false);
    expect(
      compareRecords([first], [buildRecord({ ...good, enforcement: base.enforcement })]).pass,
    ).toBe(false);
    expect(compareRecords([], [buildRecord(base)]).pass).toBe(false);
  });
  it('requires all K1 measurements and cites a failing 8K minimum even with a passing median', () => {
    const decode = buildRecord({ ...good, workload: { ...good.workload, name: 'decode-32k' } });
    const prefill = buildRecord({
      ...good,
      workload: { ...good.workload, name: 'prefill-cold-12k' },
      cache: { ...good.cache, state: 'cold' },
      results: { ...good.results, median: 110, min: 109, max: 111, perRep: [109, 110, 111] },
    });
    const slow = buildRecord({
      ...good,
      results: { ...good.results, min: 13, perRep: [13, 50, 51] },
    });
    expect(makeReport([first, decode, prefill], true).k1?.[0]?.pass).toBe(true);
    const late = buildRecord({ ...good, memory: { ...good.memory, startupCovered: false } });
    expect(makeReport([late, decode, prefill], true).k1?.[0]?.pass).toBe(false);
    expect(makeReport([first, decode], true).k1?.[0]?.pass).toBe(false);
    const report = makeReport([first, slow, decode, prefill], true);
    expect(report.k1?.[0]?.pass).toBe(false);
    expect(reportMarkdown(report)).toContain('13 FAIL (' + slow.id.slice(0, 12) + ')');
  });
  it('P0-36 AC4: shows the residency rate and fails K1 when readings are too far apart', () => {
    const names = ['decode-8k', 'decode-32k', 'prefill-cold-12k'] as const;
    const reportWith = (change: { residentHz?: number; residentMaxGapMs?: number }) => {
      const { residentHz: _hz, residentMaxGapMs: _gap, ...quality } = good.memory.quality!;
      return makeReport(
        names.map((name) =>
          buildRecord({
            ...good,
            memory: { ...good.memory, quality: { ...quality, ...change } },
            workload: { ...good.workload, name },
            cache: { ...good.cache, state: name === 'prefill-cold-12k' ? 'cold' : 'warm' },
            results: { ...good.results, median: 110, min: 109, max: 111, perRep: [109, 110, 111] },
          }),
        ),
        true,
      );
    };
    const peak = (report: ReturnType<typeof makeReport>) => report.k1?.[0]?.checks.peak.pass;
    expect(peak(reportWith({ residentHz: 5, residentMaxGapMs: 200 }))).toBe(true);
    const slow = reportWith({ residentHz: 2.5, residentMaxGapMs: 417 });
    expect(peak(slow)).toBe(false);
    expect(slow.k1?.[0]?.pass).toBe(false);
    expect(slow.valid[0]).toMatchObject({ residentHz: 2.5, residentMaxGapMs: 417 });
    const markdown = reportMarkdown(slow);
    expect(markdown).toContain('| Residency Hz | Longest residency gap (ms) |');
    expect(markdown).toContain('| 2.5 | 417 |');
    const unknown = reportWith({});
    expect(peak(unknown)).toBe(false);
    expect(reportMarkdown(unknown)).toContain('| 100.0 | ? | ? |');
  });
  it('P0-30 AC5: round-trips the version check, reports it and keeps out-of-range rows out of K1', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'memfit-version-check-'));
    dirs.push(dir);
    const checked = (versionCheck: 'in-range' | 'out-of-range', name = good.workload.name) =>
      buildRecord({
        ...good,
        engine: { ...good.engine, versionCheck },
        workload: { ...good.workload, name },
        ...(name === 'prefill-cold-12k'
          ? {
              cache: { ...good.cache, state: 'cold' as const },
              results: {
                ...good.results,
                median: 110,
                min: 109,
                max: 111,
                perRep: [109, 110, 111],
              },
            }
          : {}),
      });
    const inRange = checked('in-range');
    const path = await writeRecord(dir, inRange);
    const [read] = await reportInputs([path]);
    expect(read).toEqual(inRange);
    expect(read?.engine.versionCheck).toBe('in-range');
    expect(verifySeal(read!, { omit: ['createdAt'] })).toEqual({ idOk: true, hashOk: true });
    expect(
      benchRecordSchema.safeParse({
        ...inRange,
        engine: { ...inRange.engine, versionCheck: 'maybe' },
      }).success,
    ).toBe(false);

    const report = makeReport([inRange, first]);
    expect(report.valid.map((r) => r.versionCheck).sort()).toEqual(['in-range', null]);
    const markdown = reportMarkdown(report);
    expect(markdown).toContain('| Version check |');
    expect(markdown).toContain('| 0.0.0 | in-range |');
    expect(markdown).toContain('| 0.0.0 | ? |');

    const names = ['decode-8k', 'decode-32k', 'prefill-cold-12k'] as const;
    expect(
      makeReport(
        names.map((n) => checked('in-range', n)),
        true,
      ).k1?.[0]?.pass,
    ).toBe(true);
    expect(
      makeReport(
        names.map((n) => checked('out-of-range', n)),
        true,
      ).k1,
    ).toEqual([]);
    const mixed = makeReport(
      [
        checked('out-of-range', 'decode-8k'),
        checked('in-range', 'decode-32k'),
        checked('in-range', 'prefill-cold-12k'),
      ],
      true,
    );
    expect(mixed.k1?.[0]?.checks.decode8).toBeNull();
    expect(mixed.k1?.[0]?.pass).toBe(false);
  });
});
