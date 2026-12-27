import type { BenchFailure } from '@memfit/contracts';
import { describe, expect, it } from 'vitest';
import { buildRecord, type RecordInput } from '../record/index.ts';
import { formatRunSummary, runSummarySchema, summarizeRun } from './summary.ts';

const GIB = 2 ** 30;
const REASONS = ['on battery', 'swap delta 312 MiB'];

const row = (overrides: Partial<RecordInput> = {}) =>
  buildRecord({
    createdAt: '2026-12-01T10:00:00.000Z',
    command: ['memfit', 'bench'],
    host: {
      schema: 'memfit.host-report/0',
      chip: 'Apple M5',
      cores: { perf: 4, eff: 6, gpu: 10 },
      memBytes: 24 * GIB,
      wireLimitBytes: 18 * GIB,
      swapUsedBytes: 0,
      macos: '26.1',
      power: 'battery',
      thermal: 'nominal',
      diskFreeBytes: 200 * GIB,
      macClass: 'M5-24GB',
      engines: [],
      tools: { footprint: true, vmtouch: null, llamaServer: null },
    },
    engine: { recipeId: 'fake', version: '1.0.0', argv: ['node', 'bin.mjs'] },
    model: { file: 'm.gguf', sha256: 'a'.repeat(64), sizeBytes: 4, quant: 'Q4', arch: 'x' },
    workload: { name: 'decode-8k', promptSha256: 'b'.repeat(64), maxTokens: 256, repetitions: 1 },
    cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
    enforcement: { mode: 'enforced', capBytes: 8 * GIB, ballastBytes: 1024, wiredVerified: true },
    results: { median: 50, min: 50, max: 50, spreadPct: 0, unit: 'tok/s', perRep: [50] },
    timing: { engineStartMs: 42, workloadMs: 100 },
    memory: {
      source: 'footprint',
      residency: 'unknown',
      hz: 10,
      samples: [
        {
          tMs: 0,
          footprintBytes: 6 * GIB,
          modelResidentBytes: null,
          swapUsedBytes: 0,
          compressedBytes: 0,
          pressure: 'normal',
        },
      ],
      peakCp6Bytes: 6 * GIB,
    },
    validity: {
      status: 'INVALID',
      reasons: REASONS,
      inRun: { thermalWorst: 'nominal', thermalSamples: 1 },
      preflight: {
        acPower: false,
        thermal: 'nominal',
        freeBytes: 9 * GIB,
        swapStartBytes: 0,
        settleMs: 0,
        loadAvg1: 1,
      },
    },
    labels: ['phase0'],
    ...overrides,
  });

const run = (record = row()) => ({
  records: [record],
  paths: ['out/a.json'],
  failures: [],
  skipped: [],
});

describe('run summary (P0-62)', () => {
  it('AC3: shows peak, cap, headroom, status and every reason of an INVALID row', () => {
    const summary = summarizeRun(run());
    expect(formatRunSummary(summary)).toBe(
      [
        'decode-8k  median 50 tok/s  spread 0 %  INVALID  out/a.json',
        '  peak 6.000 GiB  cap 8.000 GiB  headroom 2.000 GiB',
        '  - on battery',
        '  - swap delta 312 MiB',
        '',
      ].join('\n'),
    );
    expect(runSummarySchema.parse(JSON.parse(JSON.stringify(summary)))).toEqual(summary);
    expect(summary.rows[0]).toMatchObject({
      status: 'INVALID',
      reasons: REASONS,
      peakBytes: 6 * GIB,
      capBytes: 8 * GIB,
      headroomBytes: 2 * GIB,
    });
  });

  it('shows a peak above the cap as negative headroom', () => {
    const { memory } = row();
    const text = formatRunSummary(
      summarizeRun(run(row({ memory: { ...memory, peakCp6Bytes: 9 * GIB } }))),
    );
    expect(text).toContain('peak 9.000 GiB  cap 8.000 GiB  headroom -1.000 GiB');
  });

  it('does not print a peak nobody sampled or a cap that was not in force', () => {
    const text = formatRunSummary(
      summarizeRun(
        run(
          row({
            memory: { ...row().memory, samples: [], peakCp6Bytes: 0 },
            enforcement: { mode: 'unenforced', freeBytes: 9 * GIB },
          }),
        ),
      ),
    );
    expect(text).toContain('  peak not recorded  cap none  headroom unknown\n');
  });

  it('keeps a workload without a result, its phase and the skipped names', () => {
    const document = {
      configuration: { workload: 'sustained' },
      phase: 'warm-up',
      reasons: ['engine ended in warm-up: exit 7', 'second'],
    } as unknown as BenchFailure;
    const summary = summarizeRun({
      records: [],
      paths: [],
      failures: [{ document, path: 'out/failures/b.json' }],
      skipped: ['decode-32k'],
    });
    expect(formatRunSummary(summary)).toBe(
      'sustained  no result  engine ended in warm-up: exit 7  out/failures/b.json\n  - second\n',
    );
    expect(summary).toMatchObject({
      rows: [{ status: 'no-result', phase: 'warm-up' }],
      skipped: ['decode-32k'],
    });
  });
});
