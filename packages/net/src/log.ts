import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { netCallSchema, type NetCall } from '@memfit/contracts';

/** `<home>/.memfit/logs/net.jsonl`: one `NetCall` per line. */
export function defaultLogPath(home: string = homedir()): string {
  return join(home, '.memfit', 'logs', 'net.jsonl');
}

/** Where `NetCall` lines go. `open` runs before a connection is opened. */
export type NetLog = {
  /** Makes sure a line can be written; throws when it cannot. */
  open(): Promise<void>;
  append(call: NetCall): Promise<void>;
};

/**
 * Appends to `path`. The directory is created for the user only (0700) and the file is
 * readable by the user only (0600). A line that is not a valid `NetCall` is never written.
 */
export function fileLog(path: string = defaultLogPath()): NetLog {
  const write = async (text: string): Promise<void> => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, text, { mode: 0o600 });
  };
  return {
    open: () => write(''),
    append: async (call) => {
      await write(`${JSON.stringify(netCallSchema.parse(call))}\n`);
    },
  };
}

/** What `readCallLog` found. */
export type CallLog = {
  /** The calls in the order they were written. */
  readonly calls: readonly NetCall[];
  /** 1-based numbers of the lines that are not a `NetCall`. Their text is not returned. */
  readonly invalidLines: readonly number[];
};

/** Reads the call log at `path` and changes nothing. A missing file is an empty log. */
export async function readCallLog(path: string = defaultLogPath()): Promise<CallLog> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { calls: [], invalidLines: [] };
    throw error;
  }
  const calls: NetCall[] = [];
  const invalidLines: number[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (line === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      // Not JSON; `undefined` fails the check below.
    }
    const call = netCallSchema.safeParse(value);
    if (call.success) calls.push(call.data);
    else invalidLines.push(index + 1);
  }
  return { calls, invalidLines };
}

/** Keeps the lines in memory; for tests and for callers that show the calls themselves. */
export function memoryLog(): NetLog & { readonly calls: NetCall[] } {
  const calls: NetCall[] = [];
  return {
    calls,
    open: () => Promise.resolve(),
    // Wrapped so that an invalid call rejects as it does in `fileLog`, instead of throwing.
    append: (call) =>
      new Promise((resolve) => {
        calls.push(netCallSchema.parse(call));
        resolve();
      }),
  };
}
