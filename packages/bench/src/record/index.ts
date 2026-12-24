import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  BENCH_RECORD_ID_OMIT,
  BENCH_RECORD_SCHEMA_ID,
  benchLabelSchema,
  benchRecordSchema,
  sealRecord,
  type BenchLabel,
  type BenchRecord,
  type EnforcementReport,
  type MemorySeries,
  type ValidityReport,
} from '@memfit/contracts';

/** Everything in a record except `schema`, `id` and `hash`. */
export type RecordInput = Omit<BenchRecord, 'schema' | 'id' | 'hash'>;

/**
 * Seals a record with `id` and `hash` from `canonical.ts` and validates it. The `id` leaves
 * out `createdAt`, but includes the execution nonce. The `hash` covers the timestamp too.
 */
export function buildRecord(input: RecordInput): BenchRecord {
  const sealed = sealRecord(
    { schema: BENCH_RECORD_SCHEMA_ID, ...input },
    {
      omit: BENCH_RECORD_ID_OMIT,
    },
  );
  return benchRecordSchema.parse(sealed);
}

/** Labels that follow from the record's own fields, in contract order, always with `phase0`. */
export function deriveLabels(enforcement: EnforcementReport, memory: MemorySeries): BenchLabel[] {
  const labels = new Set<BenchLabel>(['phase0']);
  labels.add(enforcement['mode'] === 'enforced' ? 'enforced' : 'unenforced');
  if (memory.source === 'rss-proxy') labels.add('rss-proxy');
  if (memory.residency !== 'vmtouch') labels.add('residency-unknown');
  return benchLabelSchema.options.filter((label) => labels.has(label));
}

export type Preflight = {
  readonly acPower: boolean;
  readonly thermal: string;
  readonly freeBytes: number;
  readonly swapStartBytes: number;
  readonly settleMs: number;
  readonly loadAvg1: number;
};

/** The validity report of a run whose validity checks did not run: INVALID with the reasons. */
export function invalidValidity(reasons: readonly string[], preflight: Preflight): ValidityReport {
  return {
    status: 'INVALID',
    reasons: [...reasons],
    preflight: { ...preflight },
    inRun: { thermalWorst: 'unknown', thermalSamples: 0 },
  };
}

/**
 * Replaces the home directory with `~` so records carry no user name. Only the whole
 * directory name counts: `/Users/ab` is not under `/Users/a`.
 */
export function redactHome(value: string, home: string): string {
  if (home === '' || home === '/') return value;
  const [first = '', ...rest] = value.split(home);
  return rest.reduce(
    (text, part) => text + (/^[\p{L}\p{N}_-]/u.test(part) ? home : '~') + part,
    first,
  );
}

/** `redactHome` on every string inside a JSON value; the input is not changed. */
export function redactHomeDeep<T>(value: T, home: string): T;
export function redactHomeDeep(value: unknown, home: string): unknown {
  if (typeof value === 'string') return redactHome(value, home);
  if (Array.isArray(value)) return value.map((item: unknown) => redactHomeDeep(item, home));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, redactHomeDeep<unknown>(item, home)]),
  );
}

export type ModelInfo = BenchRecord['model'];

const QUANT_PATTERN = /(?:^|[-_.])((?:I?Q\d+(?:_[A-Z0-9]+)*)|BF16|F16|F32)(?=[-_.]|$)/i;

/** Quantisation from a GGUF file name such as `qwen3-8b-Q4_K_M.gguf`, or `unknown`. */
export function parseQuant(file: string): string {
  const match = QUANT_PATTERN.exec(basename(file));
  return match?.[1]?.toUpperCase() ?? 'unknown';
}

/** File name, size, streamed sha256 and quantisation of the model file. */
export async function describeModel(path: string): Promise<ModelInfo> {
  const info = await stat(path);
  if (!info.isFile()) throw new Error(`model is not a file: ${path}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return {
    file: basename(path),
    sha256: hash.digest('hex'),
    sizeBytes: info.size,
    quant: parseQuant(path),
    // GGUF metadata is read by gguf-meta (W0-01); Phase 0 records leave the arch open.
    arch: 'unknown',
  };
}

/** Writes `<dir>/<id>.json` and returns its path. */
export async function writeRecord(dir: string, record: BenchRecord): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${record.id}.json`);
  const tmp = join(dir, `.${record.id}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
  return path;
}
