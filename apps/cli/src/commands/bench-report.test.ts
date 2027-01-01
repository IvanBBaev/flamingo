import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PARITY_REFERENCE_SCHEMA_ID,
  buildFailure,
  buildRecord,
  saveReference,
  writeFailure,
  writeRecord,
  type CompareResult,
  type RecordInput,
} from '@memfit/bench';
import { canonicalSha256, type MemorySeries } from '@memfit/contracts';
import { EXIT } from '../command.ts';
import { runBenchReport } from './bench-report.ts';
import { benchCommand } from './bench.ts';

const GIB = 2 ** 30;

/** A valid, enforced decode row: 50 tok/s, a 6 GiB peak, 200 ms to the first token. */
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
  timing: { engineStartMs: 42, workloadMs: 100 },
  memory: memory(6 * GIB),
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

function memory(peak: number): MemorySeries {
  return {
    source: 'footprint',
    residency: 'vmtouch',
    hz: 10,
    samples: [
      {
        tMs: 0,
        footprintBytes: peak,
        modelResidentBytes: 0,
        swapUsedBytes: 0,
        compressedBytes: 0,
        pressure: 'normal',
      },
    ],
    peakCp6Bytes: peak,
  };
}

let dir: string;
let small: string;
let large: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-cli-compare-'));
  small = await writeRecord(join(dir, 'small'), buildRecord(ROW));
  large = await writeRecord(join(dir, 'large'), buildRecord({ ...ROW, memory: memory(8 * GIB) }));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function run(...args: string[]) {
  let out = '';
  let err = '';
  const code = await benchCommand.run(args, {
    stdout: (text) => void (out += text),
    stderr: (text) => void (err += text),
  });
  return { code, out, err };
}

describe('memfit bench --compare: memory (P0-54)', () => {
  it('exits 1 and names memory when only the peak grew', async () => {
    const { code, out } = await run('--compare', small, large);
    expect(code).toBe(EXIT.failure);
    expect(out).toContain('| FAIL | memory |');
    const json = await run('--compare', small, large, '--json');
    expect(json.code).toBe(EXIT.failure);
    const result = JSON.parse(json.out) as CompareResult;
    expect(result.memoryTolerance).toBe(2);
    expect(result.pairs[0]).toMatchObject({
      failed: ['memory'],
      peakCp6Bytes: { before: 6 * GIB, after: 8 * GIB },
      ttftP50Ms: { before: 200, after: 200, deltaPct: 0 },
      interTokenMedianMs: { before: 20, after: 20, deltaPct: 0 },
    });
  });

  it('exits 0 within --memory-tolerance, and for a smaller peak', async () => {
    expect((await run('--compare', small, large, '--memory-tolerance', '40')).code).toBe(EXIT.ok);
    expect((await run('--compare', large, small)).code).toBe(EXIT.ok);
  });

  it('exits 2 on a bad --memory-tolerance, and when --report gets one', async () => {
    for (const value of ['', 'x', '-1']) {
      const { code } = await run('--compare', small, large, '--memory-tolerance=' + value);
      expect(code).toBe(EXIT.usage);
    }
    const report = await run('--report', small, '--memory-tolerance', '2');
    expect(report.code).toBe(EXIT.usage);
    expect(report.err).toContain('--memory-tolerance');
    expect((await run('--help')).out).toContain('--memory-tolerance <pct>');
  });
});

describe('memfit bench --report (P0-55)', () => {
  it('AC2: reads subdirectories and says how many files it skipped', async () => {
    await writeFile(join(dir, 'small', 'package.json'), '{"name":"x"}');
    const { code, out } = await run('--report', dir);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('Skipped JSON files that are not bench records: 1 (other: 1)');
    expect(out).not.toContain('## Record');
    const json = JSON.parse((await run('--report', dir, '--json')).out) as {
      valid: unknown[];
      skipped: unknown;
    };
    expect(json.valid).toHaveLength(2);
    expect(json.skipped).toEqual({ total: 1, failure: 0, journal: 0, other: 1 });
    const compared = await run('--compare', join(dir, 'small'), join(dir, 'small'));
    expect(compared.code).toBe(EXIT.ok);
    expect(compared.err).toContain('skipped 2 JSON files');
  });

  it('AC3: filters and sorts, and exits 2 on an unknown column or filter', async () => {
    const peaks = async (...args: string[]) => {
      const { out } = await run('--report', dir, '--json', ...args);
      const report = JSON.parse(out) as { valid: { peakCp6Bytes: number }[] };
      return report.valid.map((r) => r.peakCp6Bytes / GIB);
    };
    expect(await peaks('--sort', 'peak')).toEqual([6, 8]);
    expect(await peaks('--sort', 'headroom')).toEqual([8, 6]);
    expect(await peaks('--filter', 'recipe=fake,status=valid')).toHaveLength(2);
    expect(await peaks('--filter', 'recipe=other')).toEqual([]);
    const unknown = await run('--report', dir, '--sort', 'speed');
    expect(unknown.code).toBe(EXIT.usage);
    expect(unknown.err).toContain('unknown column "speed": use id, recipe');
    for (const args of [
      ['--report', dir, '--filter', 'engine=x'],
      ['--report', dir, '--filter', 'recipe=a', '--filter', 'recipe=b'],
      ['--compare', small, large, '--sort', 'peak'],
      ['--compare', small, large, '--filter', 'recipe=fake'],
    ])
      expect((await run(...args)).code).toBe(EXIT.usage);
  });

  it('prints one record file in full', async () => {
    const { out } = await run('--report', small);
    expect(out).toContain('## Valid');
    expect(out).toContain('| engine.argv | ["node","bin.mjs"] |');
    const json = JSON.parse((await run('--report', small, '--json')).out) as { record: unknown };
    expect(json.record).toEqual(buildRecord(ROW));
    expect((await run('--report', small, '--filter', 'recipe=other')).out).not.toContain(
      '## Record',
    );
  });
});

describe('memfit bench --report --thresholds (P0-56)', () => {
  const check = { workload: 'decode-8k', statistic: 'median', comparison: '>=', value: 50 };
  const thresholds = async (content: unknown) => {
    const path = join(dir, 'thresholds.txt');
    await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
    return path;
  };

  it('AC2: exits 0 when every check passes, and 1 naming the one that fails', async () => {
    const passing = await run('--report', small, '--thresholds', await thresholds([check]));
    expect(passing.code).toBe(EXIT.ok);
    expect(passing.out).toContain('## Threshold checks: PASS');
    const file = await thresholds([check, { ...check, statistic: 'min' }]);
    const failing = await run('--report', small, '--thresholds', file);
    expect(failing.code).toBe(EXIT.failure);
    expect(failing.out).toMatch(/decode-8k min ≥ 50 tok\/s \| 49 \| \w{12} \| FAIL/);
    const json = await run('--report', small, '--thresholds', file, '--json');
    expect(json.code).toBe(EXIT.failure);
    expect(JSON.parse(json.out)).toMatchObject({
      thresholds: { pass: false, configurations: [{ checks: [{ pass: true }, { pass: false }] }] },
    });
  });

  it('AC2: exits 2 on a malformed or missing file, and without --report', async () => {
    for (const content of ['[', [], [{ ...check, workload: 'decode-9k' }]]) {
      const { code, out, err } = await run(
        '--report',
        small,
        '--thresholds',
        await thresholds(content),
      );
      expect(code).toBe(EXIT.usage);
      expect(out).toBe('');
      expect(err).toContain('thresholds file ');
    }
    expect((await run('--report', small, '--thresholds', join(dir, 'none'))).code).toBe(EXIT.usage);
    const file = await thresholds([check]);
    for (const args of [
      ['--compare', small, large, '--thresholds', file],
      ['--thresholds', file],
    ])
      expect((await run(...args)).code).toBe(EXIT.usage);
    expect((await run('--help')).out).toContain('--thresholds <file>');
  });

  it('keeps the exit code of --k1, whatever its verdict', async () => {
    const { code, out } = await run('--report', small, '--k1');
    expect(code).toBe(EXIT.ok);
    expect(out).toMatch(/8 GiB: not measured\n/);
  });
});

describe('memfit bench --parity-refs and --parity-forget (P0-55)', () => {
  it('AC4: lists a stored reference and, once forgotten, no longer', async () => {
    const store = join(dir, 'parity');
    const parity = async (...args: string[]) => {
      let out = '';
      let err = '';
      const io = {
        stdout: (text: string) => void (out += text),
        stderr: (text: string) => void (err += text),
      };
      return { code: await runBenchReport(args, io, store), out, err };
    };
    const path = await saveReference(store, {
      schema: PARITY_REFERENCE_SCHEMA_ID,
      key: { recipeId: 'fake', modelSha256: 'a', ctx: 8192, promptSha256: 'b' },
      recordId: 'c'.repeat(64),
      workload: 'decode-8k',
      engineVersion: '1.0.0',
      argv: ['engine'],
      deterministic: true,
      aaBoundPct: 0,
      outputs: [{ pieces: ['x'], logprobs: null }],
    });
    const id = path.slice(store.length + 1, -'.json'.length);
    expect((await parity('--parity-refs')).out).toContain(`| ${id.slice(0, 12)} | fake |`);
    const listed = await parity('--parity-refs', '--json');
    expect(JSON.parse(listed.out)).toMatchObject([{ id, readable: true, engineVersion: '1.0.0' }]);

    const unknown = await parity('--parity-forget', '../' + id);
    expect(unknown.code).toBe(EXIT.failure);
    expect(unknown.err).toContain('no stored parity reference');
    expect((await parity('--parity-forget=' + id.slice(0, 12))).code).toBe(EXIT.ok);
    expect((await parity('--parity-refs')).out).toBe('No stored parity references.\n');
  });

  it('exits 2 on other flags, and is dispatched by memfit bench', async () => {
    for (const args of [
      ['--parity-refs', '--parity-forget', 'x'],
      ['--parity-refs', '--report', small],
      ['--parity-refs', small],
      ['--parity-forget='],
      ['--parity-forget'],
    ])
      expect((await run(...args)).code).toBe(EXIT.usage);
    expect((await run('--help')).out).toContain('--parity-forget <id>');
  });
});

describe('memfit bench: runs that did not fit (P0-57)', () => {
  const fields = {
    method: 'bench/3',
    machineSha256: 'c'.repeat(64),
    recipeId: 'fake',
    version: '1.0.0',
    recipeSha256: null,
    executableSha256: null,
    scripts: [],
    modelSha256: 'a'.repeat(64),
    tokenizerSha256: 'a'.repeat(64),
    ctx: 32768,
    batch: 'engine-default',
    microbatch: 'engine-default',
    kvK: 'engine-default',
    kvV: 'engine-default',
    offload: 'engine-default',
    cache: 'warm' as const,
    capMib: null,
    enforcedGb: 8,
    workload: 'decode-8k' as const,
    maxTokens: 256,
    repetitions: 3,
    parity: false,
    promptSha256: 'b'.repeat(64),
  };
  const configuration = (change: Partial<typeof fields>) => ({
    ...fields,
    ...change,
    id: canonicalSha256({ ...fields, ...change }),
  });
  const { host, model, cache, enforcement, command, createdAt } = ROW;
  let fits = '';
  let died = '';
  beforeAll(async () => {
    fits = join(dir, 'fits');
    died = join(dir, 'died');
    await writeRecord(fits, buildRecord({ ...ROW, configuration: configuration({}) }));
    await writeFailure(
      died,
      buildFailure({
        executionId: '00000000-0000-4000-8000-000000000001',
        configuration: configuration({ recipeId: 'other' }),
        engine: { ...ROW.engine, recipeId: 'other' },
        memory: memory(7 * GIB),
        phase: 'measure',
        exit: { class: 'signal', signal: 'SIGKILL' },
        reasons: ['engine ended'],
        ...{ host, model, cache, enforcement, command, createdAt },
      }),
    );
  });

  it('AC3: lists the failure in the report with its phase, exit and last footprint', async () => {
    const { code, out } = await run('--report', died);
    expect(code).toBe(EXIT.ok);
    expect(out).toContain('## Did not fit');
    expect(out).toMatch(/\| measure \| signal: .*SIGKILL.* \| 7(\.0+)? \| engine ended \|/);
    const json = JSON.parse((await run('--report', died, '--json')).out);
    expect(json.didNotFit).toMatchObject([
      { recipe: 'other', phase: 'measure', lastFootprintBytes: 7 * GIB },
    ]);
  });

  it('AC3: exits 1 when a side of the comparison did not fit', async () => {
    const { code, out, err } = await run('--compare', fits, died, '--comparison', 'cross-engine');
    expect(code).toBe(EXIT.failure);
    expect(out).toContain('did not fit (measure, signal: ');
    // The failure document was used, so it is not reported as skipped.
    expect(err).toBe('');
  });

  it('names a truncated failure document when reporting a directory', async () => {
    const damaged = join(dir, 'truncated.d');
    await mkdir(damaged);
    const file = join(damaged, 'failure.json');
    await writeFile(file, '{"schema":"memfit.bench-failure/0",');
    expect((await run('--report', damaged)).err).toContain(`damaged failure document ${file}`);
  });

  it('names a damaged failure document, and lists the modes in the help', async () => {
    const damaged = join(dir, 'damaged.d');
    await mkdir(damaged);
    await writeFile(join(damaged, 'f.json'), '{"schema":"memfit.bench-failure/0"}');
    expect((await run('--report', damaged)).err).toContain(
      `damaged failure document ${join(damaged, 'f.json')}`,
    );
    const help = (await run('--help')).out;
    expect(help).toContain('cross-engine');
    expect(help).toContain('cross-quant');
  });
});
