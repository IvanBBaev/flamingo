import { availableParallelism, loadavg } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  createThermalProbe,
  probeHost,
  THERMAL_INTERVAL_MS,
  type RunCommand,
  type RunResult,
} from './index.ts';
import { parseSystemFacts } from './parse.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const ok = (stdout: string): RunResult => ({ status: 'ok', stdout, detail: '' });
const failed: RunResult = { status: 'failed', stdout: '', detail: 'timed out' };
const NO_FACTS = { lowPowerMode: null, thermal: null, gpuWorkingSetBytes: null };

/** Answers `osascript` and `pmset -g therm`; every other tool fails. */
function runner(osascript: RunResult, pmset: RunResult) {
  const calls: string[] = [];
  const run: RunCommand = (file, args) => {
    calls.push(file);
    if (file === '/usr/bin/osascript') return Promise.resolve(osascript);
    return Promise.resolve(args.includes('therm') ? pmset : failed);
  };
  return { run, calls };
}

describe('parseSystemFacts', () => {
  it('reads the three values', () => {
    expect(
      parseSystemFacts('{"lowPowerMode":true,"thermalState":2,"gpuWorkingSetBytes":19069665280}\n'),
    ).toEqual({ lowPowerMode: true, thermal: 'serious', gpuWorkingSetBytes: 19069665280 });
  });

  it.each([
    [0, 'nominal'],
    [1, 'fair'],
    [2, 'serious'],
    [3, 'critical'],
    [4, null],
    [-1, null],
    [1.5, null],
    ['1', null],
    [null, null],
  ])('maps thermalState %s to %s', (thermalState, thermal) => {
    expect(parseSystemFacts(JSON.stringify({ thermalState })).thermal).toBe(thermal);
  });

  it('loses only the value that failed', () => {
    expect(
      parseSystemFacts('{"lowPowerMode":false,"thermalState":0,"gpuWorkingSetBytes":null}'),
    ).toEqual({ lowPowerMode: false, thermal: 'nominal', gpuWorkingSetBytes: null });
    expect(parseSystemFacts('{"gpuWorkingSetBytes":0}')).toEqual(NO_FACTS);
  });

  it.each(['', 'execution error', 'null', '[]', '3'])('treats %j as unreadable', (text) => {
    expect(parseSystemFacts(text)).toEqual(NO_FACTS);
  });
});

describe('probeHost and Low Power Mode, thermal state and Metal', () => {
  const probe = (osascript: RunResult, pmset: RunResult) =>
    probeHost({
      tools: {
        run: runner(osascript, pmset).run,
        canExecute: () => Promise.resolve(false),
        freeBytes: () => Promise.resolve(1),
        home: '/home',
        path: '',
      },
    });

  it.each([true, false])('reports Low Power Mode %s without a note', async (lowPowerMode) => {
    const report = await probe(
      ok(JSON.stringify({ lowPowerMode, thermalState: 1, gpuWorkingSetBytes: 7 })),
      failed,
    );
    expect(report).toMatchObject({ lowPowerMode, thermal: 'fair', gpuWorkingSetBytes: 7 });
    expect(report.notes?.join('\n')).not.toMatch(/Low Power|thermal|Metal/);
  });

  it('falls back to pmset and notes each unreadable value', async () => {
    const report = await probe(failed, ok('thermal warning level 2'));
    expect(report).toMatchObject({ lowPowerMode: null, gpuWorkingSetBytes: null });
    expect(report.thermal).toBe('warning-2');
    expect(report.notes).toEqual(
      expect.arrayContaining([
        'thermalState unreadable; using pmset -g therm',
        'Low Power Mode unreadable; using null',
        'Metal working-set limit unreadable; using null',
      ]),
    );
  });

  it('notes a thermal state no source gives', async () => {
    const report = await probe(failed, failed);
    expect(report.thermal).toBe('unknown');
    expect(report.notes).toContain('thermal state unreadable; using "unknown"');
  });
});

describe('createThermalProbe', () => {
  const NOMINAL = ok(
    'Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded\nNote: No CPU power status has been recorded\n',
  );

  it('reads thermalState first', async () => {
    const { run, calls } = runner(ok('{"thermalState":3}'), NOMINAL);
    expect(await createThermalProbe({ run, now: () => 0 })()).toBe('critical');
    expect(calls).toEqual(['/usr/bin/osascript']);
  });

  it('falls back to pmset, then to unknown', async () => {
    const fallback = runner(failed, NOMINAL);
    expect(await createThermalProbe({ run: fallback.run, now: () => 0 })()).toBe('nominal');
    expect(fallback.calls).toEqual(['/usr/bin/osascript', '/usr/bin/pmset']);
    expect(await createThermalProbe({ run: runner(failed, failed).run, now: () => 0 })()).toBe(
      'unknown',
    );
  });

  it('starts the tools at most once every five seconds', async () => {
    expect(THERMAL_INTERVAL_MS).toBe(5000);
    let at = 0;
    const states = [0, 1, 2];
    let reads = 0;
    const probe = createThermalProbe({
      run: () => Promise.resolve(ok(JSON.stringify({ thermalState: states[reads++] }))),
      now: () => at,
    });
    const seen: string[] = [];
    for (at = 0; at <= 10_000; at += 1000) seen.push(await probe());
    expect(reads).toBe(3);
    expect(seen).toEqual([
      ...Array<string>(5).fill('nominal'),
      ...Array<string>(5).fill('fair'),
      'serious',
    ]);
  });

  it('shares one read between calls that overlap', async () => {
    const { run, calls } = runner(ok('{"thermalState":0}'), NOMINAL);
    const probe = createThermalProbe({ run, now: () => 0 });
    expect(await Promise.all([probe(), probe()])).toEqual(['nominal', 'nominal']);
    expect(calls).toHaveLength(1);
  });
});

it.skipIf(process.env.MEMFIT_REAL_TOOLS !== '1')(
  'reads the three values with the real osascript (MEMFIT_REAL_TOOLS=1)',
  async () => {
    const report = await probeHost();
    expect(typeof report.lowPowerMode).toBe('boolean');
    expect(report.gpuWorkingSetBytes).toBeGreaterThan(0);
    expect(report.notes?.join('\n')).not.toMatch(/Low Power|thermal|Metal/);
    expect(await createThermalProbe()()).toBe(report.thermal);
  },
  within(30_000),
);
