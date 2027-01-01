import { ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { memorySeriesSchema } from '@memfit/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  achievedHz,
  buildSeries,
  joinSamples,
  limitNotes,
  pagingDelta,
  residencyRate,
  sampleFootprint,
  seriesLabels,
  startTop,
  treePurgeableBytes,
} from '../src/index.ts';
import { fakeTools, fixture, missing, ok, systemAnswer } from './helpers.ts';

const CF_EPOCH_OFFSET_S = 978_307_200;

type RawSample = {
  start_time: { wall_time_s: number };
  processes: Array<{ pid: number; auxiliary: { phys_footprint: number } }>;
};

/** The 3-process / 30-sample fixture, summed independently of the parser under test. */
function expectedFromFixture() {
  const raw = JSON.parse(fixture('footprint-sample-3proc.json.txt')) as { samples: RawSample[] };
  const tree = new Set([49271, 49273, 49274]);
  const rows = raw.samples.map((sample) => ({
    wallMs: (sample.start_time.wall_time_s + CF_EPOCH_OFFSET_S) * 1000,
    sum: sample.processes
      .filter((p) => tree.has(p.pid))
      .reduce((total, p) => total + p.auxiliary.phys_footprint, 0),
  }));
  const first = rows[0];
  const last = rows.at(-1);
  if (first === undefined || last === undefined) throw new Error('empty fixture');
  return {
    rows,
    startMs: first.wallMs,
    endMs: last.wallMs,
    peak: Math.max(...rows.map((r) => r.sum)),
  };
}

const PS_TREE = fixture('ps-pid-ppid.txt');

describe('AC1: peak and series for 3 processes over 30 samples', () => {
  const expected = expectedFromFixture();

  it('the fixture really has 3 processes, 30 samples and a peak mid-run', () => {
    expect(expected.rows).toHaveLength(30);
    expect(expected.peak).toBe(208291136);
    expect(expected.rows.at(-1)?.sum).toBeLessThan(expected.peak);
  });

  it('sampleFootprint returns every sample, the summed tree and the peak', async () => {
    const { tools, calls } = fakeTools({
      startMs: expected.startMs,
      executable: (path) => path === '/usr/bin/footprint',
      footprintJson: fixture('footprint-sample-3proc.json.txt'),
      answer: (file, args) =>
        file === '/bin/ps' ? ok(PS_TREE) : (systemAnswer(file, args) ?? missing(file)),
    });
    const series = await sampleFootprint(49271, {
      intervalMs: 100,
      durationMs: expected.endMs - expected.startMs,
      runStartMs: expected.startMs,
      tools,
    });

    expect(memorySeriesSchema.parse(series)).toEqual(series);
    expect(series.source).toBe('footprint');
    expect(series.residency).toBe('unknown');
    expect(series.samples).toHaveLength(30);
    expect(series.samples.map((s) => s.footprintBytes)).toEqual(expected.rows.map((r) => r.sum));
    expect(series.peakCp6Bytes).toBe(208291136);
    expect(series.hz).toBeGreaterThanOrEqual(9.5);
    expect(series.samples[0]).toMatchObject({
      tMs: 0,
      modelResidentBytes: null,
      swapUsedBytes: Math.round(10406.81 * 1024 ** 2),
      compressedBytes: 749829 * 16384,
      pressure: 'warn',
    });
    // footprint was started once, for the whole tree, slightly faster than 0.1 s.
    expect(calls.filter((c) => c.file === '/usr/bin/footprint')).toEqual([
      { file: '/usr/bin/footprint', args: ['--sample', '0.095', '49271', '49273', '49274'] },
    ]);
  });

  it('pure helpers: peak includes model residency, hz from the time span', () => {
    const ticks = [
      {
        wallMs: 1000,
        swapUsedBytes: 1,
        compressedBytes: 2,
        pressure: 'normal' as const,
        modelResidentBytes: 50,
      },
      {
        wallMs: 1150,
        swapUsedBytes: 3,
        compressedBytes: 4,
        pressure: 'warn' as const,
        modelResidentBytes: 70,
      },
    ];
    const samples = joinSamples(
      [
        { wallMs: 1100, footprintBytes: 100 },
        { wallMs: 1000, footprintBytes: 10 },
        { wallMs: 1200, footprintBytes: 90 },
        { wallMs: 990, footprintBytes: 5 },
      ],
      ticks,
      1000,
    );
    expect(samples.map((s) => [s.tMs, s.footprintBytes, s.modelResidentBytes, s.pressure])).toEqual(
      [
        [0, 5, 50, 'normal'],
        [0, 10, 50, 'normal'],
        [100, 100, 50, 'normal'],
        [200, 90, 70, 'warn'],
      ],
    );
    const series = buildSeries('footprint', 'vmtouch', samples);
    expect(series.peakCp6Bytes).toBe(160);
    expect(series.hz).toBe(15);
    expect(achievedHz([])).toBe(0);
    expect(joinSamples([{ wallMs: 1, footprintBytes: 1 }], [], 0)).toEqual([]);
  });
});

describe('AC2: fallbacks are labelled and never throw', () => {
  const TOP_TREE = '50102 1\n50103 50102\n50104 50102\n';
  const base = (file: string, args: readonly string[]) => {
    if (file === '/bin/ps' && args.includes('-A')) return ok(TOP_TREE);
    return systemAnswer(file, args);
  };

  it('no footprint: top -stats mem, labelled rss-proxy', async () => {
    const warnings: string[] = [];
    const { tools, calls } = fakeTools({
      startMs: 1_000_000,
      answer: (file, args) =>
        base(file, args) ??
        (file === '/usr/bin/top' ? ok(fixture('top-3proc.txt')) : missing(file)),
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 300,
      tools,
      onWarning: (m) => warnings.push(m),
    });
    expect(series.source).toBe('top');
    expect(seriesLabels(series)).toEqual(['rss-proxy', 'residency-unknown']);
    expect(series.samples).toHaveLength(4);
    expect(series.peakCp6Bytes).toBe((602 + 26) * 1024 ** 2 + 1040 * 1024);
    expect(warnings.some((w) => w.includes('footprint not found'))).toBe(true);
    expect(calls.find((c) => c.file === '/usr/bin/top')?.args).toEqual([
      '-l',
      '1',
      '-stats',
      'pid,mem',
      '-pid',
      '50102',
      '-pid',
      '50103',
      '-pid',
      '50104',
    ]);
  });

  it('no footprint and no top: ps RSS, labelled rss-proxy', async () => {
    const { tools } = fakeTools({
      startMs: 1_000_000,
      answer: (file, args) =>
        base(file, args) ??
        (file === '/bin/ps' && args.includes('pid=,rss=')
          ? ok(fixture('ps-rss-3proc.txt'))
          : missing(file)),
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 200,
      tools,
    });
    expect(series.source).toBe('rss-proxy');
    expect(seriesLabels(series)).toEqual(['rss-proxy', 'residency-unknown']);
    expect(series.peakCp6Bytes).toBe((375568 + 4816 + 224) * 1024);
    expect(memorySeriesSchema.safeParse(series).success).toBe(true);
  });

  it('model file without vmtouch: residency-unknown and null residency', async () => {
    const warnings: string[] = [];
    const { tools } = fakeTools({
      startMs: 1_000_000,
      executable: (path) => path === '/usr/bin/footprint',
      footprintJson: fixture('footprint-oneshot.json.txt'),
      answer: (file, args) => base(file, args) ?? missing(file),
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 100,
      modelFile: '/models/m.gguf',
      tools,
      onWarning: (m) => warnings.push(m),
    });
    expect(series.source).toBe('footprint');
    expect(series.residency).toBe('unknown');
    expect(seriesLabels(series)).toEqual(['residency-unknown']);
    expect(series.samples.every((s) => s.modelResidentBytes === null)).toBe(true);
    expect(warnings).toContain('vmtouch not found; model residency is unknown');
  });

  it('vmtouch present: residency counted into the CP6 peak, no labels', async () => {
    const { tools, calls } = fakeTools({
      startMs: 1_000_000,
      executable: (path) => path === '/usr/bin/footprint' || path === '/opt/homebrew/bin/vmtouch',
      footprintJson: fixture('footprint-oneshot.json.txt'),
      answer: (file, args) =>
        base(file, args) ??
        (file === '/opt/homebrew/bin/vmtouch'
          ? ok(fixture('vmtouch-synthetic.txt'))
          : missing(file)),
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 100,
      modelFile: '/models/m.gguf',
      tools,
    });
    expect(seriesLabels(series)).toEqual([]);
    expect(series.samples[0]?.modelResidentBytes).toBe(348 * 16384);
    expect(series.peakCp6Bytes).toBe(631194464 + 26935728 + 1065200 + 348 * 16384);
    expect(calls.find((c) => c.file === '/opt/homebrew/bin/vmtouch')?.args).toEqual([
      '-f',
      '-m',
      '1024G',
      '/models/m.gguf',
    ]);
  });

  it('every tool missing: an empty rss-proxy series and warnings, no throw', async () => {
    const warnings: string[] = [];
    const { tools } = fakeTools({ startMs: 0, answer: (file) => missing(file) });
    const series = await sampleFootprint(123, {
      intervalMs: 100,
      durationMs: 200,
      modelFile: '/models/m.gguf',
      tools,
      onWarning: (m) => warnings.push(m),
    });
    expect(series).toMatchObject({
      treeChanges: 0,
      source: 'rss-proxy',
      residency: 'unknown',
      hz: 0,
      samples: [],
      peakCp6Bytes: 0,
    });
    expect(seriesLabels(series)).toEqual(['rss-proxy', 'residency-unknown']);
    expect(warnings.length).toBeGreaterThanOrEqual(4);
  });

  it('footprint fails at runtime: empty footprint series with a warning', async () => {
    const warnings: string[] = [];
    const { tools } = fakeTools({
      startMs: 0,
      executable: (path) => path === '/usr/bin/footprint',
      footprintJson: null,
      answer: (file, args) => base(file, args) ?? missing(file),
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 100,
      tools,
      onWarning: (m) => warnings.push(m),
    });
    expect(series.samples).toEqual([]);
    expect(warnings.some((w) => w.startsWith('footprint produced no samples'))).toBe(true);
  });

  it('unreadable system observations remain unknown', async () => {
    const { tools } = fakeTools({
      startMs: 0,
      executable: (path) => path === '/usr/bin/footprint',
      footprintJson: fixture('footprint-oneshot.json.txt'),
      answer: (file) => (file === '/bin/ps' ? ok(TOP_TREE) : ok('')),
    });
    const series = await sampleFootprint(50102, { intervalMs: 100, durationMs: 0, tools });
    expect(series.samples[0]).toMatchObject({
      pressure: null,
      swapUsedBytes: null,
      compressedBytes: null,
    });
  });

  it('stops on abort and when the root process exits', async () => {
    const controller = new AbortController();
    controller.abort();
    const { tools } = fakeTools({ startMs: 0, answer: (file) => missing(file) });
    await expect(
      sampleFootprint(1, { intervalMs: 100, signal: controller.signal, tools }),
    ).resolves.toBeDefined();
    const gone = fakeTools({ startMs: 0, answer: (file) => missing(file) });
    await expect(
      sampleFootprint(1, { intervalMs: 100, tools: { ...gone.tools, isAlive: () => false } }),
    ).resolves.toBeDefined();
  });
});

describe('AC4: argv arrays only', () => {
  it('every tool call is a file plus a string array', async () => {
    const { tools, calls } = fakeTools({
      startMs: 0,
      executable: (path) => path !== '/usr/bin/footprint',
      answer: (file, args) => systemAnswer(file, args) ?? missing(file),
    });
    await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 100,
      modelFile: '/m b.gguf',
      tools,
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.file.startsWith('/') || call.file === 'vmtouch').toBe(true);
      expect(Array.isArray(call.args)).toBe(true);
      expect(call.args.every((arg) => typeof arg === 'string')).toBe(true);
    }
    // A path with a space stays one argument.
    expect(calls.some((c) => c.args.includes('/m b.gguf'))).toBe(true);
  });

  it('the sources never use a shell, exec or execSync', () => {
    const dir = new URL('../src/', import.meta.url);
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.ts'),
    );
    for (const file of files) {
      const text = readFileSync(new URL(file, dir), 'utf8');
      expect(text, file).not.toMatch(/shell\s*:/);
      expect(text, file).not.toMatch(/(?<![.\w])exec(Sync)?\(/);
      expect(text, file).not.toMatch(/\bexecFileSync\(|\bspawnSync\(/);
    }
  });
});

it('rotates the recorder for a transient child and preserves its peak', async () => {
  let poll = 0;
  const { tools } = fakeTools({
    startMs: 0,
    executable: (path) => path === '/usr/bin/footprint',
    answer: (file, args) =>
      file === '/bin/ps'
        ? ok(++poll === 2 ? '1 0\n2 1' : '1 0')
        : (systemAnswer(file, args) ?? missing(file)),
  });
  const groups: number[][] = [];
  const startFootprint = async (_: string, pids: readonly number[]) => {
    const date = new Date(groups.length * 100).toISOString();
    groups.push([...pids]);
    return {
      stop: async () =>
        ok(
          JSON.stringify({
            start_time: { date },
            processes: [
              { pid: 1, footprint: 10 },
              { pid: 2, footprint: 90 },
            ],
          }),
        ),
    };
  };
  const series = await sampleFootprint(1, {
    intervalMs: 100,
    durationMs: 200,
    tools: { ...tools, startFootprint },
  });
  expect(groups).toEqual([[1], [1, 2], [1]]);
  expect(series.treeChanges).toBe(2);
  expect(series.samples.map((s) => s.footprintBytes)).toEqual([10, 100, 10]);
  expect(series.peakCp6Bytes).toBe(100);
});

it('records a failed middle residency poll and a loss of wired memory even after recovery', async () => {
  let poll = 0;
  let vm = 0;
  const { tools } = fakeTools({
    startMs: 0,
    executable: (path) => path.endsWith('/vmtouch'),
    answer: (file, args) => {
      if (file === '/bin/ps') return ok('50102 1\n50103 50102\n50104 50102');
      if (file === '/usr/bin/top') return ok(fixture('top-3proc.txt'));
      if (file === '/usr/bin/vm_stat' && ++vm === 2)
        return ok(fixture('vm_stat.txt').replace(/Pages wired down:\s*\d+/, 'Pages wired down: 0'));
      if (file.endsWith('/vmtouch'))
        return ++poll === 2 ? missing(file) : ok('Resident Pages: 1/100');
      return systemAnswer(file, args) ?? missing(file);
    },
  });
  const result = await sampleFootprint(50102, {
    intervalMs: 100,
    durationMs: 200,
    modelFile: 'model',
    minimumWiredBytes: 1,
    tools,
  });
  expect(result.residency).toBe('unknown');
  expect(result.samples.map((s) => s.modelResidentBytes)).toEqual([16384, null, 16384]);
  expect(result.quality).toEqual({
    requestedHz: 10,
    maxGapMs: 100,
    missingSamples: 1,
    polls: 3,
    residentPolls: 2,
    residentHz: 5,
    residentMaxGapMs: 200,
    ballastVerified: false,
  });
});

describe('P0-36: the residency rate is measured on its own', () => {
  const sample = async (vmtouch: 'slow' | 'failing') => {
    let clock = 0;
    const { tools } = fakeTools({
      startMs: 0,
      executable: (path) => path.endsWith('/vmtouch') || path === '/usr/bin/footprint',
      answer: (file, args) =>
        file === '/bin/ps' ? ok('1 0') : (systemAnswer(file, args) ?? missing(file)),
    });
    const { run } = tools;
    return sampleFootprint(1, {
      intervalMs: 100,
      durationMs: 2000,
      modelFile: 'model',
      tools: {
        ...tools,
        now: () => clock,
        sleep: (ms) => {
          clock += ms;
          return Promise.resolve();
        },
        run: (file, args) => {
          if (!file.endsWith('/vmtouch')) return run!(file, args);
          if (vmtouch === 'failing') return Promise.resolve(missing(file));
          clock += 400;
          return Promise.resolve(ok('Resident Pages: 1/100'));
        },
        // The recorder is a separate process: it keeps its 100 ms whatever vmtouch does.
        startFootprint: () =>
          Promise.resolve({
            stop: () =>
              Promise.resolve(
                ok(
                  JSON.stringify({
                    samples: Array.from({ length: Math.floor(clock / 100) + 1 }, (_, i) => ({
                      start_time: { wall_time_s: i / 10 - CF_EPOCH_OFFSET_S },
                      processes: [{ pid: 1, auxiliary: { phys_footprint: 10 } }],
                    })),
                  }),
                ),
              ),
          }),
      },
    });
  };

  it('AC1: a slow vmtouch shows in the residency fields, not in the footprint fields', async () => {
    const series = await sample('slow');
    expect(memorySeriesSchema.parse(series)).toEqual(series);
    expect(series.hz).toBeCloseTo(10, 1);
    expect(series.quality?.maxGapMs).toBeCloseTo(100, 0);
    expect(series.quality?.residentHz).toBeCloseTo(2.5, 1);
    expect(series.quality?.residentMaxGapMs).toBeCloseTo(400, 0);
  });

  it('AC2: a run without any reading has neither field', async () => {
    const { quality } = await sample('failing');
    expect(quality?.residentPolls).toBe(0);
    expect(quality).not.toHaveProperty('residentHz');
    expect(quality).not.toHaveProperty('residentMaxGapMs');
  });

  it('AC2: counts the time before the first reading, across a failed one and to the end', () => {
    const tick = (wallMs: number, modelResidentBytes: number | null) => ({
      wallMs,
      swapUsedBytes: 0,
      compressedBytes: 0,
      pressure: 'normal' as const,
      modelResidentBytes,
    });
    const ticks = [tick(1100, 1), tick(1200, null), tick(1300, 1)];
    expect(residencyRate(ticks, 1000, 1300)).toEqual({ residentHz: 5, residentMaxGapMs: 200 });
    expect(residencyRate(ticks, 700, 1300)?.residentMaxGapMs).toBe(400);
    expect(residencyRate(ticks, 1000, 1800)?.residentMaxGapMs).toBe(500);
    expect(residencyRate([tick(1000, null)], 1000, 1100)).toBeNull();
  });
});

describe('P0-48: the kernel peak next to the sampled one', () => {
  type Proc = { pid: number; now: number; peak?: number };

  /** A recorder with one answer per start; every snapshot is 100 ms after the one before. */
  const sample = async (options: {
    readonly segments: readonly (readonly Proc[][] | null)[];
    readonly trees?: readonly string[];
  }) => {
    let poll = 0;
    let started = 0;
    let snapshot = 0;
    const heard: string[] = [];
    const { tools } = fakeTools({
      startMs: 0,
      executable: (path) => path === '/usr/bin/footprint',
      answer: (file, args) =>
        file === '/bin/ps'
          ? ok(options.trees?.[poll++] ?? options.trees?.at(-1) ?? '1 0')
          : (systemAnswer(file, args) ?? missing(file)),
    });
    const series = await sampleFootprint(1, {
      intervalMs: 100,
      durationMs: 200,
      onWarning: (m) => heard.push(m),
      tools: {
        ...tools,
        startFootprint: () => {
          const segment = options.segments[started++] ?? null;
          return Promise.resolve({
            stop: () =>
              Promise.resolve(
                ok(
                  segment === null
                    ? 'not JSON'
                    : JSON.stringify({
                        samples: segment.map((processes) => ({
                          start_time: { date: new Date(snapshot++ * 100).toISOString() },
                          processes: processes.map(({ pid, now, peak }) => ({
                            pid,
                            auxiliary: { phys_footprint: now, phys_footprint_peak: peak },
                          })),
                        })),
                      }),
                ),
              ),
          });
        },
      },
    });
    expect(memorySeriesSchema.parse(JSON.parse(JSON.stringify(series)))).toEqual(series);
    return { series, heard };
  };

  it('AC1: a spike between two samples is in the kernel peak only', async () => {
    const { series } = await sample({
      segments: [
        [
          [{ pid: 1, now: 100, peak: 100 }],
          [{ pid: 1, now: 110, peak: 900 }],
          [{ pid: 1, now: 120, peak: 900 }],
        ],
      ],
    });
    expect(series.sampledPeakBytes).toBe(120);
    expect(series.kernelPeakBytes).toBe(900);
    expect(series.peakCp6Bytes).toBe(120);
    expect(series).not.toHaveProperty('notes');
  });

  it('AC1: real output gives the sum of the last peaks of the tree', async () => {
    const expected = expectedFromFixture();
    const raw = JSON.parse(fixture('footprint-sample-3proc.json.txt')) as {
      samples: { processes: { pid: number; auxiliary: { phys_footprint_peak: number } }[] }[];
    };
    const last = new Map<number, number>();
    for (const { processes } of raw.samples)
      for (const p of processes) last.set(p.pid, p.auxiliary.phys_footprint_peak);
    const { tools } = fakeTools({
      startMs: expected.startMs,
      executable: (path) => path === '/usr/bin/footprint',
      footprintJson: fixture('footprint-sample-3proc.json.txt'),
      answer: (file, args) =>
        file === '/bin/ps' ? ok(PS_TREE) : (systemAnswer(file, args) ?? missing(file)),
    });
    const series = await sampleFootprint(49271, { intervalMs: 100, durationMs: 0, tools });
    expect(series.sampledPeakBytes).toBe(expected.peak);
    expect(series.kernelPeakBytes).toBe(
      [49271, 49273, 49274].reduce((sum, pid) => sum + (last.get(pid) ?? 0), 0),
    );
    expect(series.kernelPeakBytes).toBeGreaterThanOrEqual(expected.peak);
  });

  it('adds a process that ended, and counts one measured in two segments once', async () => {
    const { series } = await sample({
      trees: ['1 0', '1 0\n2 1', '1 0'],
      segments: [
        [[{ pid: 1, now: 10, peak: 15 }]],
        [
          [
            { pid: 1, now: 10, peak: 20 },
            { pid: 2, now: 90, peak: 95 },
          ],
        ],
        [[{ pid: 1, now: 10, peak: 30 }]],
      ],
    });
    expect(series.treeChanges).toBe(2);
    expect(series.sampledPeakBytes).toBe(100);
    expect(series.kernelPeakBytes).toBe(30 + 95);
  });

  it('AC2: no kernel peak when the output, or one process of it, has none', async () => {
    const none = await sample({ segments: [[[{ pid: 1, now: 100 }]]] });
    expect(none.series).not.toHaveProperty('kernelPeakBytes');
    expect(none.series.sampledPeakBytes).toBe(100);
    const partial = await sample({
      trees: ['1 0\n2 1'],
      segments: [
        [
          [
            { pid: 1, now: 100, peak: 200 },
            { pid: 2, now: 50 },
          ],
        ],
      ],
    });
    expect(partial.series).not.toHaveProperty('kernelPeakBytes');
    expect(partial.series.sampledPeakBytes).toBe(150);
  });

  it('keeps output that does not parse as a note and still tells the caller', async () => {
    const { series, heard } = await sample({ segments: [null] });
    expect(series.notes).toEqual(['footprint produced no samples (unparsed output)']);
    expect(heard).toEqual(series.notes);
    expect(series).not.toHaveProperty('sampledPeakBytes');
    expect(series).not.toHaveProperty('kernelPeakBytes');
  });

  it('keeps a missing tool and unreadable residency as notes', async () => {
    const { tools } = fakeTools({
      startMs: 0,
      executable: (path) => path.endsWith('/vmtouch'),
      answer: (file, args) => {
        if (file === '/bin/ps') return ok('50102 1');
        if (file === '/usr/bin/top') return ok(fixture('top-3proc.txt'));
        return systemAnswer(file, args) ?? missing(file);
      },
    });
    const series = await sampleFootprint(50102, {
      intervalMs: 100,
      durationMs: 100,
      modelFile: 'model',
      tools,
    });
    expect(series.source).toBe('top');
    expect(series.notes).toEqual([
      '/usr/bin/footprint not found; falling back to top',
      'vmtouch gave no residency; incomplete coverage',
      'incomplete memory sample; unavailable values are unknown',
    ]);
    expect(series.sampledPeakBytes).toBe(602 * 1024 ** 2);
    expect(series).not.toHaveProperty('kernelPeakBytes');
  });

  it('limits the notes to 20 different texts, and the contract refuses more', () => {
    const texts = Array.from({ length: 30 }, (_, i) => `note ${i}`);
    expect(limitNotes(['note 0', ...texts])).toEqual(texts.slice(0, 20));
    const series = buildSeries('footprint', 'unknown', []);
    expect(memorySeriesSchema.safeParse({ ...series, notes: texts }).success).toBe(false);
    // A series written before the fields existed.
    expect(memorySeriesSchema.safeParse(series).success).toBe(true);
  });
});

describe('P0-49: paging evidence', () => {
  type Reading = {
    free?: number;
    purgeable?: number;
    counters?: readonly [number, number, number, number];
  };

  const vmStat = ({ free = 100, purgeable = 5, counters = [0, 0, 0, 0] }: Reading) =>
    ok(
      [
        'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
        `Pages free: ${free}.`,
        `Pages purgeable: ${purgeable}.`,
        'Pages occupied by compressor: 1.',
        `Pageins: ${counters[0]}.`,
        `Pageouts: ${counters[1]}.`,
        `Swapins: ${counters[2]}.`,
        `Swapouts: ${counters[3]}.`,
      ].join('\n'),
    );

  /** One tick per entry of `readings`; `null` is a `vm_stat` that failed. */
  const sample = async (options: {
    readonly readings: readonly (Reading | null)[];
    readonly trees?: readonly string[];
    readonly topPurgeable?: (pids: readonly number[]) => ReturnType<typeof ok>;
  }) => {
    let tick = 0;
    let poll = 0;
    const { tools, calls, purgeableStarts } = fakeTools({
      startMs: 0,
      ...(options.topPurgeable === undefined ? {} : { topPurgeable: options.topPurgeable }),
      answer: (file, args) => {
        if (file === '/bin/ps')
          return ok(options.trees?.[poll++] ?? options.trees?.at(-1) ?? '1 0');
        if (file === '/usr/bin/top') return ok('PID MEM\n1 10K\n2 10K\n');
        if (file !== '/usr/bin/vm_stat') return systemAnswer(file, args) ?? missing(file);
        const reading = options.readings[tick++];
        return reading == null ? missing(file) : vmStat(reading);
      },
    });
    const series = await sampleFootprint(1, {
      intervalMs: 100,
      durationMs: (options.readings.length - 1) * 100,
      tools,
    });
    expect(series.samples).toHaveLength(options.readings.length);
    expect(memorySeriesSchema.parse(JSON.parse(JSON.stringify(series)))).toEqual(series);
    return { series, calls, purgeableStarts };
  };

  it('AC1, AC3: gives the deltas, the lowest free memory and the purgeable pages', async () => {
    const { series, calls } = await sample({
      readings: [
        { free: 90, purgeable: 5, counters: [1000, 200, 30, 4] },
        { free: 20, purgeable: 0, counters: [1005, 200, 31, 4] },
        { free: 70, purgeable: 9, counters: [1100, 207, 33, 10] },
      ],
    });
    expect(series.paging).toEqual({ pageIns: 100, pageOuts: 7, swapIns: 3, swapOuts: 6 });
    expect(series.minFreeBytes).toBe(20 * 16384);
    expect(series.samples.map((s) => s.systemPurgeableBytes)).toEqual([5 * 16384, 0, 9 * 16384]);
    expect(series.treePurgeablePeakBytes).toBe(0);
    // The peak does not count any of it, and no extra `vm_stat` ran.
    expect(series.peakCp6Bytes).toBe(10 * 1024);
    expect(calls.filter(({ file }) => file === '/usr/bin/vm_stat')).toHaveLength(3);
  });

  it.each([0, 1, 2])('AC1: a failed reading at tick %i gives no negative delta', async (failed) => {
    const readings: (Reading | null)[] = [
      { counters: [10, 10, 10, 10] },
      { counters: [20, 20, 20, 20] },
      { counters: [40, 40, 40, 40] },
    ];
    readings[failed] = null;
    const { series } = await sample({ readings });
    const delta = [20, 30, 10][failed];
    expect(series.paging).toEqual({
      pageIns: delta,
      pageOuts: delta,
      swapIns: delta,
      swapOuts: delta,
    });
    expect(series.samples[failed]).not.toHaveProperty('systemPurgeableBytes');
  });

  it('AC1: fewer than two readings give no paging, and none gives no free memory', async () => {
    const one = await sample({ readings: [null, { counters: [5, 5, 5, 5] }, null] });
    expect(one.series).not.toHaveProperty('paging');
    expect(one.series.minFreeBytes).toBe(100 * 16384);
    const none = await sample({ readings: [null, null] });
    expect(none.series).not.toHaveProperty('paging');
    expect(none.series).not.toHaveProperty('minFreeBytes');
  });

  it('AC1: a counter that went backwards makes the paging unknown, with a note', async () => {
    // The last reading is above the first again: only the step in between shows it.
    const { series } = await sample({
      readings: [
        { counters: [10, 10, 10, 10] },
        { counters: [20, 20, 20, 3] },
        { counters: [30, 30, 30, 30] },
      ],
    });
    expect(series).not.toHaveProperty('paging');
    expect(series.notes).toContain('a vm_stat counter went backwards; paging is unknown');
  });

  it('AC1: pagingDelta notices each counter', () => {
    const start = { pageIns: 5, pageOuts: 5, swapIns: 5, swapOuts: 5 };
    expect(pagingDelta([])).toBeNull();
    expect(pagingDelta([start])).toBeNull();
    expect(pagingDelta([start, start])).toEqual({
      pageIns: 0,
      pageOuts: 0,
      swapIns: 0,
      swapOuts: 0,
    });
    for (const name of ['pageIns', 'pageOuts', 'swapIns', 'swapOuts'] as const)
      expect(pagingDelta([start, { ...start, [name]: 4 }]), name).toBe('backwards');
  });

  it('keeps the largest purgeable sum of a complete reading, over every tree', async () => {
    const { series, purgeableStarts } = await sample({
      readings: [{}, {}, {}],
      trees: ['1 0', '1 0\n2 1', '1 0'],
      topPurgeable: (pids) =>
        pids.length === 1
          ? ok('PID PURG\n1 8K\n')
          : ok('PID PURG\n1 900K\nPID PURG\n1 16K\n2 4K\nPID PURG\n1 8K\n2 4K\n'),
    });
    expect(purgeableStarts.map(({ pids }) => pids)).toEqual([[1], [1, 2], [1]]);
    expect(series.treePurgeablePeakBytes).toBe(20 * 1024);
    expect(series.notes?.some((note) => note.includes('purgeable'))).toBe(false);
    expect(treePurgeableBytes([], [1])).toBeNull();
  });

  it('says why the purgeable memory of the tree is unknown', async () => {
    const gone = await sample({ readings: [{}, {}], topPurgeable: () => missing('/usr/bin/top') });
    expect(gone.series).not.toHaveProperty('treePurgeablePeakBytes');
    expect(gone.series.notes).toContain(
      'top gave no purgeable memory of the process tree (/usr/bin/top: spawn /usr/bin/top ENOENT)',
    );
    const partial = await sample({
      readings: [{}, {}],
      trees: ['1 0\n2 1'],
      topPurgeable: () => ok('PID PURG\n1 8K\n'),
    });
    expect(partial.series).not.toHaveProperty('treePurgeablePeakBytes');
    expect(partial.series.notes).toContain(
      'top gave no purgeable memory of the process tree (no complete reading)',
    );
  });

  it.each(['footprint', 'top'] as const)(
    'AC2: the %s rate stays at or above the requested one, with one reading a second',
    async (source) => {
      let clock = 0;
      const { tools, calls, purgeableStarts } = fakeTools({
        startMs: 0,
        executable: (path) => source === 'footprint' && path === '/usr/bin/footprint',
        answer: (file, args) => {
          if (file === '/bin/ps') return ok('1 0');
          if (file === '/usr/bin/top') return ok('PID MEM\n1 10K\n');
          return systemAnswer(file, args) ?? missing(file);
        },
      });
      const { run } = tools;
      const series = await sampleFootprint(1, {
        intervalMs: 100,
        durationMs: 5000,
        tools: {
          ...tools,
          now: () => clock,
          sleep: (ms) => {
            clock += ms;
            return Promise.resolve();
          },
          run: (file, args) => {
            // Starting `top` for the purgeable column takes seconds: a poll must never do it.
            clock += args.includes('pid,purg') ? 3000 : 5;
            return run!(file, args);
          },
          startFootprint: (_path, _pids, intervalMs) =>
            Promise.resolve({
              stop: () =>
                Promise.resolve(
                  ok(
                    JSON.stringify({
                      samples: Array.from(
                        { length: Math.floor(clock / intervalMs) + 1 },
                        (_, i) => ({
                          start_time: { wall_time_s: (i * intervalMs) / 1000 - CF_EPOCH_OFFSET_S },
                          processes: [{ pid: 1, auxiliary: { phys_footprint: 10 } }],
                        }),
                      ),
                    }),
                  ),
                ),
            }),
        },
      });
      expect(series.source).toBe(source);
      expect(series.hz).toBeGreaterThanOrEqual(10);
      expect(series.quality?.polls).toBeGreaterThanOrEqual(50);
      expect(series.treePurgeablePeakBytes).toBe(0);
      expect(purgeableStarts).toEqual([{ pids: [1], intervalMs: 1000 }]);
      expect(calls.some(({ args }) => args.includes('pid,purg'))).toBe(false);
    },
  );

  it('an immediate stop reports a missing tool without signalling a child', async () => {
    const kill = vi.spyOn(ChildProcess.prototype, 'kill').mockReturnValue(false);
    try {
      const reader = await startTop('/nonexistent/memfit-top', [1], 1000);
      expect(await reader.stop()).toMatchObject({ status: 'missing', stdout: '' });
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it('AC3: a series written before the fields existed still validates', () => {
    const series = buildSeries('footprint', 'unknown', [
      {
        tMs: 0,
        footprintBytes: 1,
        modelResidentBytes: null,
        swapUsedBytes: 0,
        compressedBytes: 0,
        pressure: 'normal',
      },
    ]);
    expect(memorySeriesSchema.parse(series)).toEqual(series);
    for (const part of [
      { minFreeBytes: -1 },
      { treePurgeablePeakBytes: null },
      { paging: { pageIns: 1, pageOuts: 1, swapIns: 1 } },
      { paging: { pageIns: -1, pageOuts: 1, swapIns: 1, swapOuts: 1 } },
    ])
      expect(memorySeriesSchema.safeParse({ ...series, ...part }).success).toBe(false);
  });
});
