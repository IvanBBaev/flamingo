import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BENCH_FAILURE_SCHEMA_ID,
  benchFailureSchema,
  BENCH_RECORD_ID_OMIT,
  BENCH_RECORD_SCHEMA_ID,
  benchRecordSchema,
  verifySeal,
  type BenchFailure,
  type BenchRecord,
} from '@memfit/contracts';
import { byId } from './shared.ts';

/** What a skipped file is, by its schema id; `other` is every JSON file memfit cannot name. */
export const SKIPPED_KINDS = ['failure', 'journal', 'other'] as const;
export type SkippedKind = (typeof SKIPPED_KINDS)[number];
export type SkippedFile = { readonly path: string; readonly kind: SkippedKind };

export type ReportInputs = {
  readonly records: BenchRecord[];
  /** JSON files found in a directory that are not bench records, sorted by path. */
  readonly skipped: SkippedFile[];
  /**
   * The failure documents among `skipped` whose schema and seal are right, sorted by id. Copies
   * of one document count once.
   */
  readonly failures: BenchFailure[];
  /** The other failure documents: damaged, so nothing in them can be used. */
  readonly unreadableFailures: string[];
};

/** The schema id without its version: a record of another version is refused, not skipped. */
const RECORD_FAMILY = BENCH_RECORD_SCHEMA_ID.slice(0, BENCH_RECORD_SCHEMA_ID.lastIndexOf('/') + 1);
const JOURNAL_FAMILY = 'memfit.matrix-journal/';

/** `null` for a file that claims to be a bench record, else what to count it as. */
function foreignKind(text: string): SkippedKind | null {
  let schema: unknown;
  try {
    schema = (JSON.parse(text) as { schema?: unknown } | null)?.schema;
  } catch {
    // A cut-off bench record must not disappear from a report.
    return text.includes(RECORD_FAMILY) ? null : 'other';
  }
  if (typeof schema !== 'string') return 'other';
  if (schema.startsWith(RECORD_FAMILY)) return null;
  if (schema === BENCH_FAILURE_SCHEMA_ID) return 'failure';
  return schema.startsWith(JOURNAL_FAMILY) ? 'journal' : 'other';
}

function parseFailure(text: string): BenchFailure | null {
  const { success, data } = benchFailureSchema.safeParse(JSON.parse(text));
  if (!success) return null;
  const { hashOk, idOk } = verifySeal(data, { omit: BENCH_RECORD_ID_OMIT });
  return hashOk && idOk ? data : null;
}

/**
 * Reads the records of files and of directories with their subdirectories. A foreign JSON file
 * in a directory is skipped and returned by kind. Damaged bench records, and a file named
 * directly that is not one, throw: reports fail closed, unlike opportunistic timing estimates.
 */
export async function readReportInputs(inputs: readonly string[]): Promise<ReportInputs> {
  const found = new Set<string>();
  const named = new Set<string>();
  for (const input of inputs) {
    if ((await stat(input)).isDirectory()) {
      for (const f of await readdir(input, { withFileTypes: true, recursive: true })) {
        if (f.isFile() && f.name.endsWith('.json')) found.add(join(f.parentPath, f.name));
      }
    } else named.add(input);
  }
  const records: BenchRecord[] = [];
  const skipped: SkippedFile[] = [];
  const failures = new Map<string, BenchFailure>();
  const unreadableFailures: string[] = [];
  for (const path of [...new Set([...found, ...named])].sort()) {
    try {
      const text = await readFile(path, 'utf8');
      const kind = named.has(path) ? null : foreignKind(text);
      if (kind !== null) {
        skipped.push({ path, kind });
        if (kind === 'failure') {
          const failure = parseFailure(text);
          if (failure) failures.set(failure.id, failure);
          else unreadableFailures.push(path);
        }
        continue;
      }
      const row = benchRecordSchema.parse(JSON.parse(text));
      const { hashOk, idOk } = verifySeal(row, { omit: BENCH_RECORD_ID_OMIT });
      if (!hashOk || !idOk) throw new Error('record id or hash mismatch');
      records.push(row);
    } catch (error) {
      throw new Error(path + ': ' + (error as Error).message, { cause: error });
    }
  }
  return {
    records: records.sort(byId),
    skipped,
    failures: [...failures.values()].sort(byId),
    unreadableFailures,
  };
}

/** Only the records of `readReportInputs`. */
export async function reportInputs(inputs: readonly string[]): Promise<BenchRecord[]> {
  return (await readReportInputs(inputs)).records;
}
