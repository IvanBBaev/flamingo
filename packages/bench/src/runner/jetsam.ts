import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Where macOS writes `JetsamEvent-*.ips`; readable without root for an administrator account. */
export const JETSAM_REPORT_DIR = '/Library/Logs/DiagnosticReports';

const POLL_MS = 500;
/** The report is written shortly after the kill. */
const WAIT_MS = 5000;

/**
 * Why the system killed `pid`, from the text of one jetsam report. The report lists every
 * process of the moment; only a killed one has a `reason`. Null when `pid` was not killed or
 * the text is not such a report.
 */
export function parseJetsamReport(text: string, pid: number): string | null {
  let body: unknown;
  try {
    // One line of JSON with the report's metadata, then the report itself.
    body = JSON.parse(text.slice(text.indexOf('\n') + 1));
  } catch {
    return null;
  }
  const { processes } = (body ?? {}) as { processes?: unknown };
  if (!Array.isArray(processes)) return null;
  for (const entry of processes as unknown[]) {
    const { pid: listed, reason } = (entry ?? {}) as { pid?: unknown; reason?: unknown };
    if (listed === pid && typeof reason === 'string' && reason !== '') return reason;
  }
  return null;
}

/** The jetsam reason of `pid` in a report written since `sinceMs` (wall clock), or null. */
export type JetsamReason = (pid: number, sinceMs: number) => Promise<string | null>;

async function search(dir: string, pid: number, sinceMs: number): Promise<string | null> {
  for (const name of await readdir(dir)) {
    if (!name.startsWith('JetsamEvent') || !name.endsWith('.ips')) continue;
    const path = join(dir, name);
    if ((await stat(path)).mtimeMs < sinceMs) continue;
    const reason = parseJetsamReport(await readFile(path, 'utf8'), pid);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Looks for the report until `waitMs` is over. An account that may not read the directory gets
 * no answer: the exit then stays the signal that was seen.
 */
export function jetsamReader(dir = JETSAM_REPORT_DIR, waitMs = WAIT_MS): JetsamReason {
  return async (pid, sinceMs) => {
    for (let waited = 0; ; waited += POLL_MS) {
      try {
        const reason = await search(dir, pid, sinceMs);
        if (reason !== null) return reason;
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        // ENOENT can be a report that was rotated away between the listing and the read.
        if (code === 'EACCES' || code === 'EPERM') return null;
      }
      if (waited >= waitMs) return null;
      await delay(POLL_MS);
    }
  };
}
