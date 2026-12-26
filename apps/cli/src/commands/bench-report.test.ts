import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRecord, writeRecord, type CompareResult, type RecordInput } from '@memfit/bench';
import type { MemorySeries } from '@memfit/contracts';
import { EXIT } from '../command.ts';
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
