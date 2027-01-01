import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MemorySeries } from '@memfit/contracts';
import { buildRecord, writeRecord, type RecordInput } from '../index.ts';
import {
  makeReport,
  parseReportFilter,
  readReportInputs,
  recordMarkdown,
  reportMarkdown,
  type ReportOptions,
} from '../report.ts';

const GIB = 2 ** 30;

/** Launch, ready, peak and end: the model pages move the CP6 peak away from the footprint. */
const MEMORY: MemorySeries = {
  source: 'footprint',
  residency: 'vmtouch',
  hz: 10,
  startupCovered: true,
  samples: [
    sample(0, 1, 0),
    sample(900, 2, 0),
    sample(1000, 3, 0),
    sample(2000, 4, 2.5),
    sample(3000, 5, 1),
  ],
  peakCp6Bytes: 6.5 * GIB,
};

function sample(tMs: number, footprint: number, model: number) {
  return {
    tMs,
    footprintBytes: footprint * GIB,
    modelResidentBytes: model * GIB,
    swapUsedBytes: 0,
    compressedBytes: 0,
    pressure: 'normal' as const,
  };
}

/** A valid, enforced decode row whose engine is ready at 1000 ms. */
const ROW: RecordInput = {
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
    power: 'ac',
    thermal: 'nominal',
    diskFreeBytes: 200 * GIB,
    macClass: 'M5-24GB',
    engines: [],
    tools: { footprint: true, vmtouch: null, llamaServer: null },
  },
  engine: { recipeId: 'fake', version: '1.0.0', argv: ['node', 'bin.mjs'] },
  model: { file: 'm-Q4_K_M.gguf', sha256: 'a'.repeat(64), sizeBytes: 4, quant: 'Q4', arch: 'x' },
  workload: { name: 'decode-8k', promptSha256: 'b'.repeat(64), maxTokens: 256, repetitions: 3 },
  cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
  enforcement: { mode: 'enforced', capBytes: 8 * GIB, ballastBytes: 1024, wiredVerified: true },
  results: { median: 50, min: 49, max: 51, spreadPct: 4, unit: 'tok/s', perRep: [49, 50, 51] },
  latency: {
    ttftMs: { p50: 200, p90: null, p95: null },
    interTokenMedianMs: 20,
    sustainedDropPct: null,
    usableAnswerMedianMs: 5000,
  },
  timing: { engineStartMs: 1000, workloadMs: 100 },
  memory: MEMORY,
  validity: {
    status: 'valid',
    reasons: [],
    inRun: { thermalWorst: 'nominal', thermalSamples: 1 },
    preflight: {
      acPower: true,
      thermal: 'nominal',
      freeBytes: 9 * GIB,
      swapStartBytes: 0,
      settleMs: 0,
      loadAvg1: 1,
    },
  },
  labels: ['enforced', 'phase0'],
};

const INVALID = (...reasons: string[]): RecordInput => ({
  ...ROW,
  validity: { ...ROW.validity, status: 'INVALID', reasons },
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-report-content-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** The first row of a section of the Markdown, by column header. */
function firstRow(markdown: string, section = '## Valid'): Record<string, string> {
  const lines = markdown.slice(markdown.indexOf(section + '\n')).split('\n');
  const split = (line: string) => line.slice(2, -2).split(' | ');
  const at = lines.findIndex((line) => line.startsWith('| ID '));
  const values = split(lines[at + 2]!);
  return Object.fromEntries(split(lines[at]!).map((header, i) => [header, values[i]!]));
}
const rowOf = (input: RecordInput) => firstRow(reportMarkdown(makeReport([buildRecord(input)])));
const footprintOf = (input: RecordInput) => makeReport([buildRecord(input)]).valid[0]!.footprint;

describe('report rows (P0-55)', () => {
  it('AC1: shows the conditions, the headroom and the three footprint values', () => {
    const parity = {
      mode: 'tolerance' as const,
      referenceRecordId: 'c'.repeat(64),
      agreementTokens: 12,
      top1AgreementPct: 98.44,
      aaBoundPct: 0,
      pass: true,
    };
    expect(
      rowOf({ ...ROW, engine: { ...ROW.engine, versionCheck: 'in-range' }, parity }),
    ).toMatchObject({
      Version: '1.0.0',
      'Version check': 'in-range',
      Context: '32768',
      Repetitions: '3',
      Cache: 'warm',
      Cap: '8 GiB',
      Enforcement: 'verified',
      'CP6 peak (GiB)': '6.500',
      'Headroom to cap (GiB)': '1.500',
      'Footprint ready (GiB)': '3.000',
      'Footprint at peak (GiB)': '4.000',
      'Footprint at end (GiB)': '5.000',
      Parity: 'pass (tolerance, 12 tok, top-1 98.4 %, reference cccccccccccc)',
      Labels: 'enforced, phase0',
    });
  });

  it('says so when there is no cap, no verification or no sample, and never shows zero', () => {
    const enforcement = { mode: 'unenforced' as const, freeBytes: GIB };
    expect(rowOf({ ...ROW, enforcement })).toMatchObject({
      Cap: 'unenforced',
      Enforcement: 'none',
      'Headroom to cap (GiB)': 'no cap',
      Parity: 'not recorded',
    });
    expect(
      rowOf({ ...ROW, enforcement: { ...enforcement, requestedBytes: 8 * GIB } }).Enforcement,
    ).toBe('none, 8 GiB requested but not applied');
    expect(
      rowOf({
        ...ROW,
        enforcement: { mode: 'enforced', capBytes: 6 * GIB, ballastBytes: 1, wiredVerified: false },
      }),
    ).toMatchObject({ Enforcement: 'NOT verified', 'Headroom to cap (GiB)': '-0.500' });
    expect(rowOf({ ...ROW, memory: { ...MEMORY, samples: [], peakCp6Bytes: 0 } })).toMatchObject({
      'CP6 peak (GiB)': 'not recorded',
      'Headroom to cap (GiB)': 'not recorded',
      'Footprint ready (GiB)': 'not recorded',
      'Footprint at peak (GiB)': 'not recorded',
      'Footprint at end (GiB)': 'not recorded',
    });
  });

  it('gives the ready footprint only where the record says when the engine was ready', () => {
    const { startupCovered: _covered, ...unknown } = MEMORY;
    expect(footprintOf({ ...ROW, memory: unknown }).readyBytes).toBeNull();
    expect(footprintOf({ ...ROW, memory: { ...MEMORY, startupCovered: false } })).toEqual({
      readyBytes: null,
      peakBytes: 4 * GIB,
      endBytes: 5 * GIB,
    });
    // Three cold launches store the sum of their start times: only the trials tell them apart.
    const cold: RecordInput = { ...ROW, cache: { ...ROW.cache, state: 'cold' } };
    expect(footprintOf(cold).readyBytes).toBeNull();
    const trials = (ttftMs: number): RecordInput => ({
      ...cold,
      timing: {
        engineStartMs: 2700,
        workloadMs: 100,
        coldTrials: [
          {
            cache: cold.cache,
            enforcement: cold.enforcement,
            engineStartMs: 950,
            loadMs: null,
            prefillMs: null,
            ttftMs,
          },
        ],
      },
    });
    expect(footprintOf(trials(100)).readyBytes).toBe(3 * GIB);
    // The next sample may belong to the second launch.
    expect(footprintOf(trials(10)).readyBytes).toBeNull();
  });

  it('counts INVALID records by reason, whatever numbers the reasons carry', () => {
    const report = makeReport([
      buildRecord(ROW),
      buildRecord(INVALID('swap delta 12.5 MiB', 'on battery')),
      buildRecord(INVALID('swap delta 3 MiB')),
    ]);
    expect(report.invalidByReason).toEqual([
      { reason: 'swap delta N MiB', rows: 2 },
      { reason: 'on battery', rows: 1 },
    ]);
    expect(reportMarkdown(report)).toContain('| swap delta N MiB | 2 |');
  });
});

describe('report inputs (P0-55)', () => {
  it('AC2: reads subdirectories and counts foreign JSON files by kind', async () => {
    await writeRecord(dir, buildRecord(ROW));
    await writeRecord(join(dir, 'older', 'day'), buildRecord(INVALID('on battery')));
    const foreign: Record<string, string> = {
      'failures/f.json': '{"schema":"memfit.bench-failure/0"}',
      'journal/matrix-journal.json': '{"schema":"memfit.matrix-journal/0","entries":[]}',
      'older/package.json': '{"name":"x"}',
      'older/null.json': 'null',
      'older/broken.json': '{',
      'older/notes.txt': 'not JSON',
    };
    for (const [name, text] of Object.entries(foreign)) {
      await mkdir(join(dir, name, '..'), { recursive: true });
      await writeFile(join(dir, name), text);
    }
    const { records, skipped } = await readReportInputs([dir]);
    expect(records).toHaveLength(2);
    expect(skipped.map(({ path, kind }) => [path.slice(dir.length + 1), kind])).toEqual([
      ['failures/f.json', 'failure'],
      ['journal/matrix-journal.json', 'journal'],
      ['older/broken.json', 'other'],
      ['older/null.json', 'other'],
      ['older/package.json', 'other'],
    ]);
    const report = makeReport(records, false, { skipped });
    expect(report.skipped).toEqual({ total: 5, failure: 1, journal: 1, other: 3 });
    expect(reportMarkdown(report)).toContain(
      'Skipped JSON files that are not bench records: 5 (failure documents: 1, matrix journals: 1, other: 3)',
    );
  });

  it('keeps a record name in the stderr of a truncated failure out of its schema', async () => {
    const file = join(dir, 'failure.json');
    await writeFile(
      file,
      '{"schema":"memfit.bench-failure/0","stderrTail":"memfit.bench-record/0"',
    );
    expect((await readReportInputs([dir])).unreadableFailures).toEqual([file]);
    await expect(readReportInputs([file])).rejects.toThrow(file);

    await writeFile(file, '{"schema":"memfit.bench-record/0","note":"memfit.bench-failure/0"');
    await expect(readReportInputs([dir])).rejects.toThrow(file);
  });

  it('warns about truncated and unsupported failures without using their data', async () => {
    const clipped = join(dir, 'a.json');
    const newer = join(dir, 'b.json');
    const note = join(dir, 'c.json');
    await writeFile(clipped, '{"schema" : "memfit.bench-failure/0","phase":');
    await writeFile(newer, '{"schema":"memfit.bench-failure/7"}');
    await writeFile(note, '{"note":"memfit.bench-failure/0"');
    const result = await readReportInputs([dir]);
    expect(result.unreadableFailures).toEqual([clipped, newer]);
    expect(result.failures).toEqual([]);
    expect(result.skipped.map((f) => f.kind)).toEqual(['failure', 'failure', 'other']);
    await expect(readReportInputs([clipped])).rejects.toThrow(clipped);
  });

  it('counts aliases of a path once and keeps records from distinct files', async () => {
    const row = JSON.stringify(buildRecord(ROW));
    const first = join(dir, 'first.json');
    await writeFile(first, row);
    await writeFile(join(dir, 'copy.json'), row);
    await writeRecord(dir, buildRecord(INVALID('on battery')));
    const { records } = await readReportInputs([dir, first, dir + '/./first.json']);
    expect(records).toHaveLength(3);
    expect(makeReport(records).failureRate).toBe(1 / 3);
  });

  it('keeps named-file validation when a directory includes the same path', async () => {
    const alias = dir + '/./other.json';
    await writeFile(join(dir, 'other.json'), '{}');
    await expect(readReportInputs([alias, dir])).rejects.toThrow(alias);
  });

  it('counts linked directory inputs once and keeps explicit file checks', async () => {
    const root = join(dir, 'root');
    const link = join(dir, 'alias');
    const record = await writeRecord(root, buildRecord(ROW));
    await symlink(root, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect((await readReportInputs([link, root, record])).records).toHaveLength(1);
    await writeFile(join(root, 'other.json'), '{}');
    const named = join(link, 'other.json');
    await expect(readReportInputs([root, named])).rejects.toThrow(named);
    await expect(readReportInputs([named, root])).rejects.toThrow(named);
  });

  it.skipIf(process.platform === 'win32')('resolves a link before its parent segment', async () => {
    const link = join(dir, 'link');
    const nested = join(dir, 'other', 'sub');
    await mkdir(nested, { recursive: true });
    await symlink(nested, link, 'dir');
    const first = join(dir, 'run.json');
    const second = link + '/../run.json';
    await writeFile(first, JSON.stringify(buildRecord(ROW)));
    await writeFile(join(dir, 'other', 'run.json'), JSON.stringify(buildRecord(INVALID('busy'))));
    expect((await readReportInputs([first, second])).records).toHaveLength(2);
    const viaRoot = await readReportInputs([link + '/..']);
    expect(makeReport(viaRoot.records).failureRate).toBe(1);
    await writeFile(first, '{}');
    await expect(readReportInputs([first, second])).rejects.toThrow(first);
  });

  it('refuses damaged records in a subdirectory, and a named file that is not a record', async () => {
    const path = await writeRecord(join(dir, 'sub'), buildRecord(ROW));
    const text = JSON.stringify(buildRecord(ROW));
    for (const damaged of [
      text.slice(0, -20),
      text.replace('"median":50', '"median":51'),
      text.replace('bench-record/0', 'bench-record/9'),
    ]) {
      await writeFile(path, damaged);
      await expect(readReportInputs([dir])).rejects.toThrow(path);
    }
    await writeFile(path, '{}');
    await expect(readReportInputs([path])).rejects.toThrow(path);
    await expect(readReportInputs([dir, path])).rejects.toThrow(path);
  });
});

describe('report filter and sort (P0-55)', () => {
  const other = { ...ROW, engine: { ...ROW.engine, recipeId: 'other' } };
  const records = [
    buildRecord({ ...ROW, results: { ...ROW.results, median: 50.5 } }),
    buildRecord({ ...other, memory: { ...MEMORY, samples: [], peakCp6Bytes: 0 } }),
    buildRecord({ ...other, workload: { ...ROW.workload, name: 'decode-32k' } }),
    buildRecord(INVALID('on battery')),
  ];
  const report = (options: ReportOptions) => makeReport(records, false, options);

  it('AC3: filters by recipe, workload and status', () => {
    const filtered = report({ filter: parseReportFilter('recipe=other,workload=decode-32k') });
    expect(filtered.valid.map((r) => [r.recipe, r.workload])).toEqual([['other', 'decode-32k']]);
    expect(filtered.invalid).toEqual([]);
    expect(reportMarkdown(filtered)).toContain(
      'Filter recipe=other,workload=decode-32k: 1 of 4 records shown',
    );
    const invalid = report({ filter: parseReportFilter('status=invalid') });
    expect([invalid.valid.length, invalid.invalid.length]).toEqual([0, 1]);
  });

  it('a status filter does not hide how many records are INVALID', () => {
    const valid = report({ filter: { status: 'valid' } });
    expect(valid.invalid).toEqual([]);
    expect(valid.failureRate).toBe(0.25);
    expect(valid.invalidByReason).toEqual([{ reason: 'on battery', rows: 1 }]);
  });

  it('AC3: sorts by a column, rows without the value last', () => {
    expect(report({ sort: 'recipe' }).valid.map((r) => r.recipe)).toEqual([
      'fake',
      'other',
      'other',
    ]);
    expect(report({ sort: 'median' }).valid.map((r) => r.median)).toEqual([50, 50, 50.5]);
    expect(report({ sort: 'peak' }).valid.at(-1)?.peakCp6Bytes).toBeNull();
    expect(() => report({ sort: 'speed' })).toThrow('unknown column "speed"');
  });

  it.each(['', 'recipe', 'recipe=', 'engine=x', 'status=ok', 'workload=x', 'recipe=a,recipe=b'])(
    'rejects the filter "%s"',
    (text) => expect(() => parseReportFilter(text)).toThrow(),
  );
});

it('shows late readings in the full record and keeps missing readings blank', () => {
  const samples = [
    sample(0, 1, 0),
    { ...sample(900, 2, 0), systemPurgeableBytes: 0 },
    { ...sample(1000, 3, 0), systemPurgeableBytes: GIB },
    { ...sample(2000, 4, 0), pressure: null },
  ];
  const markdown = recordMarkdown(buildRecord({ ...ROW, memory: { ...MEMORY, samples } }));
  expect(markdown).toContain('| pressure | systemPurgeableBytes |');
  expect(markdown).toContain('| normal | 0 |');
  expect(markdown).toContain(`| normal | ${GIB} |`);
  expect(markdown).toContain('| null |  |');
  expect(markdown).not.toContain('undefined');
});

it('prints one record in full, with every sample and nothing that is not in it (P0-55)', () => {
  const record = buildRecord(ROW);
  const markdown = recordMarkdown(record);
  expect(markdown).toContain(`| id | ${record.id} |`);
  expect(markdown).toContain('| results.perRep | [49,50,51] |');
  expect(markdown).toContain('| cache.residencyBeforePct | null |');
  expect(markdown).toContain(`| 2000 | ${4 * GIB} | ${2.5 * GIB} | 0 | 0 | normal |`);
  expect(markdown).not.toContain('parity');
  expect(markdown.split('\n').filter((line) => /^\| \d+ \|/.test(line))).toHaveLength(5);
});
