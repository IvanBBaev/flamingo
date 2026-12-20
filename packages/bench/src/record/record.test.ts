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
  parseQuant,
  redactHome,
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
    labels: deriveLabels({ mode: 'unenforced', freeBytes: 1024 }, MEMORY),
  };
}

describe('record', () => {
  it('parses the quantisation from the file name', () => {
    expect(parseQuant('/x/qwen3-8b-Q4_K_M.gguf')).toBe('Q4_K_M');
    expect(parseQuant('model.iq3_xxs.gguf')).toBe('IQ3_XXS');
    expect(parseQuant('model-F16.gguf')).toBe('F16');
    expect(parseQuant('model.gguf')).toBe('unknown');
  });

  it('redacts the home directory', () => {
    expect(redactHome('/Users/a/models/m.gguf', '/Users/a')).toBe('~/models/m.gguf');
    expect(redactHome('--model=/Users/a/m', '/Users/a')).toBe('--model=~/m');
    expect(redactHome('/x', '/')).toBe('/x');
  });

  it('derives labels in contract order', () => {
    expect(deriveLabels({ mode: 'unenforced', freeBytes: 1 }, MEMORY)).toEqual([
      'unenforced',
      'rss-proxy',
      'residency-unknown',
      'phase0',
    ]);
    expect(
      deriveLabels(
        { mode: 'enforced', capBytes: 1, ballastBytes: 1, wiredVerified: true },
        { ...MEMORY, source: 'footprint', residency: 'vmtouch' },
      ),
    ).toEqual(['enforced', 'phase0']);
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
      quant: 'Q8_0',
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
  await writeFile(
    join(dir, 'tampered.json'),
    JSON.stringify({ ...newer, timing: { engineStartMs: 0, workloadMs: 0 } }),
  );
  expect(await readRecords(dir)).toEqual([newer, older]);
});
