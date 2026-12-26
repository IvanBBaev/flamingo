// The crash journal of a matrix (P0-59). A cell that takes the Mac down leaves no error and no
// record, only the entry that was synced before it started and never closed.
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

const entrySchema = z.strictObject({
  /** Counted from 0 as in `matrix-log.jsonl`; -1 is the canary. */
  index: z.int().min(-1),
  pass: z.int().positive(),
  /** SHA-256 of the cell's settings: the index moves when the matrix file is edited. */
  cell: z.string(),
  startedAt: z.string(),
  /** Absent while the cell runs. */
  endedAt: z.string().optional(),
});
const journalSchema = z.strictObject({
  schema: z.literal('memfit.matrix-journal/0'),
  entries: z.array(entrySchema),
});
export type JournalEntry = z.infer<typeof entrySchema>;

/**
 * `<out>/journal/matrix-journal.json`. Not in `<out>` itself: `memfit bench --report <out>`
 * reads every JSON file there as a record.
 */
export function matrixJournalPath(out: string): string {
  return join(out, 'journal', 'matrix-journal.json');
}

async function sync(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Replaces the file; resolves once the content and its name are on the disk. */
async function writeSynced(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  const handle = await open(temporary, 'w');
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
  await sync(dirname(path));
}

export type MatrixJournal = {
  /** Entries an earlier run left open: the bench or the Mac stopped in these cells. */
  readonly crashed: readonly JournalEntry[];
  /** Writes and syncs an open entry; await the result to close it. */
  readonly start: (
    entry: Pick<JournalEntry, 'index' | 'pass' | 'cell'>,
  ) => Promise<() => Promise<void>>;
};

/** Reads the journal under the bench lock. Closed entries of earlier runs are dropped. */
export async function openMatrixJournal(
  out: string,
  timestamp: () => string,
): Promise<MatrixJournal> {
  const path = matrixJournalPath(out);
  let entries: JournalEntry[] = [];
  try {
    entries = journalSchema.parse(JSON.parse(await readFile(path, 'utf8'))).entries;
  } catch (error) {
    // An unreadable journal may hide a cell that takes the Mac down: refuse to go on.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error(`${path} is not a matrix journal; remove it to run every cell`, {
        cause: error,
      });
  }
  const crashed = entries.filter((entry) => entry.endedAt === undefined);
  entries = [...crashed];
  await mkdir(dirname(path), { recursive: true });
  await sync(out);
  const save = () =>
    writeSynced(
      path,
      JSON.stringify({ schema: 'memfit.matrix-journal/0', entries }, null, 2) + '\n',
    );
  return {
    crashed,
    async start(cell) {
      const entry: JournalEntry = { ...cell, startedAt: timestamp() };
      // A cell that runs again answers for itself: its old open entries are settled.
      entries = entries.filter((e) => e.endedAt !== undefined || e.cell !== entry.cell);
      entries.push(entry);
      await save();
      return async () => {
        entry.endedAt = timestamp();
        await save();
      };
    },
  };
}
