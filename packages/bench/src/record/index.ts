import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  BENCH_FAILURE_SCHEMA_ID,
  BENCH_RECORD_ID_OMIT,
  BENCH_RECORD_SCHEMA_ID,
  benchFailureSchema,
  benchLabelSchema,
  benchRecordSchema,
  sealRecord,
  verifySeal,
  type BenchFailure,
  type BenchLabel,
  type BenchRecord,
  type EnforcementReport,
  type MemorySeries,
  type ValidityReport,
} from '@memfit/contracts';
import { capBytesOf } from '../phases/cache/ballast-size.ts';

export {
  describeModel,
  fileSha256,
  modelAtContext,
  modelFiles,
  type DescribedModel,
  type ModelFile,
  type ModelInfo,
} from './model.ts';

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

/** What `--enforced 16` caps a run at. */
const SIMULATED_16GB_CAP = capBytesOf(16);

/**
 * Labels that follow from the record's own fields, in contract order, always with `phase0`.
 * `simulated-16GB` needs a verified cap of exactly 16 GB on a Mac with more memory than that
 * (method §3): on a 16 GB Mac nothing is simulated, and an unverified cap simulates nothing.
 */
export function deriveLabels(
  enforcement: EnforcementReport,
  memory: MemorySeries,
  host: { readonly memBytes: number },
): BenchLabel[] {
  const labels = new Set<BenchLabel>(['phase0']);
  labels.add(enforcement.mode === 'enforced' ? 'enforced' : 'unenforced');
  if (
    enforcement.mode === 'enforced' &&
    enforcement.wiredVerified &&
    enforcement.capBytes === SIMULATED_16GB_CAP &&
    host.memBytes > SIMULATED_16GB_CAP
  ) {
    labels.add('simulated-16GB');
  }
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

/** Writes `<dir>/<id>.json` and returns its path. */
export function writeRecord(dir: string, record: BenchRecord): Promise<string> {
  return writeSealed(dir, record);
}

/** Everything in a failure document except `schema`, `id` and `hash`. */
export type FailureInput = Omit<BenchFailure, 'schema' | 'id' | 'hash'>;

/** Directory under `--out` for failure documents; readers of records never look into it. */
export const FAILURES_DIR = 'failures';

/** Seals and validates a failure document, with the same `id` and `hash` rules as a record. */
export function buildFailure(input: FailureInput): BenchFailure {
  return benchFailureSchema.parse(
    sealRecord({ schema: BENCH_FAILURE_SCHEMA_ID, ...input }, { omit: BENCH_RECORD_ID_OMIT }),
  );
}

/** Writes `<out>/failures/<id>.json` and returns its path. */
export function writeFailure(out: string, failure: BenchFailure): Promise<string> {
  return writeSealed(join(out, FAILURES_DIR), failure);
}

export type StoredFailure = { readonly document: BenchFailure; readonly path: string };

/** The sealed failure documents under `<out>/failures/`, newest first; other files are skipped. */
export async function readFailures(out: string): Promise<StoredFailure[]> {
  const dir = join(out, FAILURES_DIR);
  const files = await readdir(dir, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const found: StoredFailure[] = [];
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue;
    const path = join(dir, file.name);
    try {
      const document = benchFailureSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      const seal = verifySeal(document, { omit: BENCH_RECORD_ID_OMIT });
      if (seal.idOk && seal.hashOk) found.push({ document, path });
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    }
  }
  return found.sort((a, b) => Date.parse(b.document.createdAt) - Date.parse(a.document.createdAt));
}

async function writeSealed(dir: string, record: { readonly id: string }): Promise<string> {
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
