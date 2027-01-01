import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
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
const family = (id: string) => id.slice(0, id.lastIndexOf('/') + 1);
const RECORD_FAMILY = family(BENCH_RECORD_SCHEMA_ID);
const FAILURE_FAMILY = family(BENCH_FAILURE_SCHEMA_ID);
const JOURNAL_FAMILY = 'memfit.matrix-journal/';

/** A named file must be a record. In a directory, keep damaged failures visible as warnings. */
function readDocument(text: string, named: boolean): { kind: SkippedKind | null; value: unknown } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (named) throw error;
    // The writer puts the schema first. A record name in stderrTail must not turn a
    // damaged failure into a fatal record error. Stay strict for ambiguous fragments.
    const header = /^\s*\{\s*"schema"\s*:\s*"([^"]*)/.exec(text)?.[1];
    if (!header?.startsWith(FAILURE_FAMILY) && text.includes(RECORD_FAMILY)) throw error;
    const schema = /"schema"\s*:\s*"([^"]*)/.exec(text)?.[1];
    return { kind: schema?.startsWith(FAILURE_FAMILY) ? 'failure' : 'other', value: null };
  }
  const schema = (value as { schema?: unknown } | null)?.schema;
  if (named) return { kind: null, value };
  if (typeof schema !== 'string') return { kind: 'other', value };
  if (schema.startsWith(RECORD_FAMILY)) return { kind: null, value };
  if (schema.startsWith(FAILURE_FAMILY)) return { kind: 'failure', value };
  return { kind: schema.startsWith(JOURNAL_FAMILY) ? 'journal' : 'other', value };
}

function parseFailure(value: unknown): BenchFailure | null {
  const { success, data } = benchFailureSchema.safeParse(value);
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
  const paths = new Map<string, string>();
  const named = new Set<string>();
  for (const input of inputs) {
    // Resolve links on disk before joining paths. On POSIX, link/.. is the parent of
    // the link's target. Keep the caller's spelling for diagnostics and named-file checks.
    const target = await realpath(input);
    if ((await stat(target)).isDirectory()) {
      const prefix = input.endsWith(sep) ? input : input + sep;
      for (const f of await readdir(target, { withFileTypes: true, recursive: true })) {
        if (!f.isFile() || !f.name.endsWith('.json')) continue;
        const file = join(f.parentPath, f.name);
        if (!paths.has(file)) paths.set(file, prefix + relative(target, file));
      }
    } else {
      named.add(input);
      paths.set(target, input);
    }
  }
  const records: BenchRecord[] = [];
  const skipped: SkippedFile[] = [];
  const failures = new Map<string, BenchFailure>();
  const unreadableFailures: string[] = [];
  for (const path of [...paths.values()].sort()) {
    try {
      const text = await readFile(path, 'utf8');
      const { kind, value } = readDocument(text, named.has(path));
      if (kind !== null) {
        skipped.push({ path, kind });
        if (kind === 'failure') {
          const failure = parseFailure(value);
          if (failure) failures.set(failure.id, failure);
          else unreadableFailures.push(path);
        }
        continue;
      }
      const row = benchRecordSchema.parse(value);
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
