import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { entriesOf, isRealDirectory } from './entries.ts';

/** Where `pull` keeps unfinished downloads (see `../pull/files.ts`). */
export const PARTIAL_DIR = '.partial';

/** `<id>--<file>.gguf.part` and what `pull` writes next to it. */
const PARTIAL_NAME =
  /^(?<partial>.+--.+\.gguf\.part)(?<suffix>\.json|\.lock|\.lock\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/;

export type PartialGroup = {
  /** File name of the partial; the file itself may be gone. */
  readonly name: string;
  hasPartial: boolean;
  hasSidecar: boolean;
  hasLock: boolean;
  /** Locks that were written but never linked into place. */
  readonly leftovers: string[];
};

/** The regular files in `<root>/.partial`, one group per download, sorted by name. */
export async function partialGroups(root: string): Promise<PartialGroup[]> {
  const dir = join(root, PARTIAL_DIR);
  if (!(await isRealDirectory(dir))) return [];
  const groups = new Map<string, PartialGroup>();
  for (const entry of await entriesOf(dir)) {
    const match = entry.isFile() ? PARTIAL_NAME.exec(entry.name)?.groups : undefined;
    const name = match?.['partial'];
    if (name === undefined) continue;
    const group = groups.get(name) ?? {
      name,
      hasPartial: false,
      hasSidecar: false,
      hasLock: false,
      leftovers: [],
    };
    groups.set(name, group);
    const suffix = match?.['suffix'];
    if (suffix === undefined) group.hasPartial = true;
    else if (suffix === '.json') group.hasSidecar = true;
    else if (suffix === '.lock') group.hasLock = true;
    else group.leftovers.push(entry.name);
  }
  return [...groups.values()];
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists and belongs to another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The running process that holds a pull lock, or `null` when there is none. */
export async function liveOwner(root: string, group: PartialGroup): Promise<number | null> {
  if (!group.hasLock) return null;
  let text: string;
  try {
    const path = join(root, PARTIAL_DIR, `${group.name}.lock`);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      text = await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const pid = Number(text.trim());
  return Number.isSafeInteger(pid) && pid > 0 && alive(pid) ? pid : null;
}

/**
 * The running process that pulls a file of model `id`, or `null`. Ids may contain `--`, so a
 * pull of `a--b` also counts for `a`: that refuses too much, never too little.
 */
export async function pullerOf(root: string, id: string): Promise<number | null> {
  for (const group of await partialGroups(root)) {
    if (!group.name.startsWith(`${id}--`)) continue;
    const owner = await liveOwner(root, group);
    if (owner !== null) return owner;
  }
  return null;
}
