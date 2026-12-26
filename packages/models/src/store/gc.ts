import type { Dirent } from 'node:fs';
import { lstat, readlink, rmdir, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { PullError } from '../pull/errors.ts';
import { lockPartial } from '../pull/files.ts';
import { recordedFile } from './digest.ts';
import { entriesOf, fileBehind, isModelEntry, modelIds } from './entries.ts';
import { inStore } from './errors.ts';
import { PARTIAL_DIR, liveOwner, partialGroups, pullerOf, type PartialGroup } from './partials.ts';

const HOUR_MS = 60 * 60 * 1000;
/** An unfinished download this old is not going to be continued. */
export const MAX_PARTIAL_AGE_MS = 7 * 24 * HOUR_MS;
/** Younger ones may belong to a pull that is just starting or ending. */
const ORPHAN_AGE_MS = HOUR_MS;

export type GarbageKind =
  /** An imported model whose file is gone. */
  | 'broken-link'
  /** The recorded digest of an imported model that is gone. */
  | 'stale-digest'
  /** A model directory with nothing in it. */
  | 'empty-model-dir'
  /** An unfinished download nobody continued, or its sidecar. */
  | 'stale-partial'
  /** A sidecar without its download, or a lock without its process. */
  | 'orphan';

export type Garbage = {
  readonly path: string;
  readonly kind: GarbageKind;
  readonly bytes: number;
};

/** Where macOS mounts external and network volumes. */
export const VOLUMES_DIR = '/Volumes';

export type GarbageOptions = {
  /** Milliseconds since the epoch; default now. */
  readonly now?: number;
  /** Default `VOLUMES_DIR`. */
  readonly volumesDir?: string;
  /** Default `MAX_PARTIAL_AGE_MS`. */
  readonly maxPartialAgeMs?: number;
  /** Reports what would be removed and removes nothing. */
  readonly dryRun?: boolean;
};

type Sweep = {
  readonly root: string;
  readonly volumesDir: string;
  readonly now: number;
  readonly maxPartialAgeMs: number;
  readonly dryRun: boolean;
};

/** The file as garbage when it is a regular file older than `ageMs`, else `null`. */
async function olderThan(
  sweep: Sweep,
  path: string,
  ageMs: number,
  kind: GarbageKind,
): Promise<Garbage | null> {
  try {
    const stats = await lstat(path);
    if (!stats.isFile() || stats.mtimeMs >= sweep.now - ageMs) return null;
    return { path, kind, bytes: stats.size };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** The old download with its sidecar, or an old sidecar that is alone. */
async function stalePartial(sweep: Sweep, partial: string): Promise<Garbage[]> {
  const sidecar = `${partial}.json`;
  const stale = await olderThan(sweep, partial, sweep.maxPartialAgeMs, 'stale-partial');
  if (stale !== null) {
    // The sidecar describes a file that goes away, so its own age does not matter.
    const described = await olderThan(sweep, sidecar, -Infinity, 'stale-partial');
    return described === null ? [stale] : [stale, described];
  }
  const partialExists = (await olderThan(sweep, partial, -Infinity, 'stale-partial')) !== null;
  if (partialExists) return [];
  const orphan = await olderThan(sweep, sidecar, ORPHAN_AGE_MS, 'orphan');
  return orphan === null ? [] : [orphan];
}

async function sweepPartial(sweep: Sweep, group: PartialGroup): Promise<Garbage[]> {
  const { root, dryRun } = sweep;
  const partialDir = join(root, PARTIAL_DIR);
  const garbage: Garbage[] = [];
  for (const name of group.leftovers) {
    const leftover = await olderThan(sweep, join(partialDir, name), ORPHAN_AGE_MS, 'orphan');
    if (leftover === null) continue;
    if (!dryRun) await unlink(leftover.path);
    garbage.push(leftover);
  }
  if ((await liveOwner(root, group)) !== null) return garbage;

  const partial = join(partialDir, group.name);
  const deadLock = await olderThan(sweep, `${partial}.lock`, ORPHAN_AGE_MS, 'orphan');
  const found = await stalePartial(sweep, partial);
  if (found.length === 0 && deadLock === null) return garbage;
  if (dryRun) return [...garbage, ...found, ...(deadLock === null ? [] : [deadLock])];

  // Under the lock of `pull`, so that no pull can start to continue what is being removed.
  let unlock: () => Promise<void>;
  try {
    unlock = await lockPartial({
      root,
      partialDir,
      partial,
      sidecar: `${partial}.json`,
      lock: `${partial}.lock`,
      // Not used for locking.
      modelDir: root,
      final: partial,
    });
  } catch (error) {
    if (error instanceof PullError && error.code === 'busy') return garbage;
    throw error;
  }
  try {
    // Looked up again: a pull may have run before the lock was taken.
    for (const item of await stalePartial(sweep, partial)) {
      await unlink(item.path);
      garbage.push(item);
    }
  } finally {
    // Taking the lock replaced the dead one; this removes it.
    await unlock();
  }
  if (deadLock !== null) garbage.push(deadLock);
  return garbage;
}

/**
 * True when the link points into a volume that is not mounted. Its file is not known to be
 * gone: it comes back with the disk, so the link is kept.
 */
async function onMissingVolume(sweep: Sweep, link: string): Promise<boolean> {
  const target = resolve(dirname(link), await readlink(link));
  const volumes = `${sweep.volumesDir}${sep}`;
  if (!target.startsWith(volumes)) return false;
  const [volume = ''] = target.slice(volumes.length).split(sep);
  try {
    await stat(join(sweep.volumesDir, volume));
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

/** The broken links of a model that can go, and the digest records left without a model. */
async function modelGarbage(
  sweep: Sweep,
  modelDir: string,
  entries: readonly Dirent[],
): Promise<Garbage[]> {
  const garbage: Garbage[] = [];
  const kept = new Set<string>();
  for (const entry of entries.filter(isModelEntry)) {
    const path = join(modelDir, entry.name);
    const gone = entry.isSymbolicLink() && (await fileBehind(path)) === 'gone';
    if (gone && !(await onMissingVolume(sweep, path))) {
      garbage.push({ path, kind: 'broken-link', bytes: 0 });
    } else {
      kept.add(entry.name);
    }
  }
  for (const entry of entries) {
    const file = entry.isFile() ? recordedFile(entry.name) : null;
    if (file === null || kept.has(file)) continue;
    const path = join(modelDir, entry.name);
    garbage.push({ path, kind: 'stale-digest', bytes: (await lstat(path)).size });
  }
  return garbage;
}

async function sweepModel(sweep: Sweep, id: string): Promise<Garbage[]> {
  const { root, dryRun } = sweep;
  // A pull creates the directory of the model just before it moves the file there.
  if ((await pullerOf(root, id)) !== null) return [];
  const modelDir = join(root, id);
  const entries = await entriesOf(modelDir);
  const garbage = await modelGarbage(sweep, modelDir, entries);
  if (!dryRun) for (const { path } of garbage) await unlink(path);
  if (garbage.length < entries.length) return garbage;
  if (!dryRun) {
    try {
      await rmdir(modelDir);
    } catch (error) {
      // Something was put there meanwhile: it is not empty any more.
      if ((error as NodeJS.ErrnoException).code === 'ENOTEMPTY') return garbage;
      throw error;
    }
  }
  return [...garbage, { path: modelDir, kind: 'empty-model-dir', bytes: 0 }];
}

/**
 * Removes what no command needs any more and returns it: links whose file is gone, digest
 * records without a model, empty model directories, old unfinished downloads and what
 * interrupted pulls left behind. A model file is never removed, a link is never followed, and
 * what a running pull holds is kept. So is a link into a volume that is not mounted.
 */
export function collectGarbage(
  dir: string,
  options: GarbageOptions = {},
): Promise<readonly Garbage[]> {
  const sweep: Sweep = {
    root: resolve(dir),
    volumesDir: resolve(options.volumesDir ?? VOLUMES_DIR),
    now: options.now ?? Date.now(),
    maxPartialAgeMs: options.maxPartialAgeMs ?? MAX_PARTIAL_AGE_MS,
    dryRun: options.dryRun ?? false,
  };
  return inStore(`clean up ${sweep.root}`, async () => {
    const garbage: Garbage[] = [];
    for (const id of await modelIds(sweep.root)) garbage.push(...(await sweepModel(sweep, id)));
    for (const group of await partialGroups(sweep.root)) {
      garbage.push(...(await sweepPartial(sweep, group)));
    }
    return garbage;
  });
}
