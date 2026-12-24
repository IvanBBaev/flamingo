import { statfs } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const GIB = 2 ** 30;

/** Free space a write of memfit always leaves: a Mac without it cannot grow its swap. */
export const FREE_SPACE_FLOOR_BYTES = 10 * GIB;

export type FileSystemStats = {
  /** Blocks available to this user. */
  readonly bavail: number;
  readonly bsize: number;
};

export type GuardDeps = {
  /** Default `fs.statfs`. */
  readonly statfs?: (path: string) => Promise<FileSystemStats>;
};

export type FreeSpace = {
  readonly dir: string;
  readonly freeBytes: number;
  /** Bytes the refused write needs; 0 when its size is not known. */
  readonly neededBytes: number;
  readonly floorBytes: number;
};

function gib(bytes: number): string {
  return `${(bytes / GIB).toFixed(2)} GiB`;
}

/** A write that would leave less free space than the floor. Nothing was written. */
export class FreeSpaceError extends Error {
  override readonly name = 'FreeSpaceError';
  readonly code = 'low-space';
  readonly dir: string;
  readonly freeBytes: number;
  readonly neededBytes: number;
  readonly floorBytes: number;

  constructor({ dir, freeBytes, neededBytes, floorBytes }: FreeSpace) {
    const needs =
      neededBytes === 0
        ? 'the download has no known size'
        : `the download needs ${gib(neededBytes)}`;
    // Rounded up, so that freeing the amount shown is enough.
    const missing = Math.ceil(((neededBytes + floorBytes - freeBytes) / GIB) * 100) / 100;
    super(
      `not enough free space for ${dir}: ${gib(freeBytes)} free, ${needs}, and ` +
        `${gib(floorBytes)} must stay free; free at least ${missing.toFixed(2)} GiB more ` +
        'or use a directory on another disk',
    );
    this.dir = dir;
    this.freeBytes = freeBytes;
    this.neededBytes = neededBytes;
    this.floorBytes = floorBytes;
  }
}

/** Free bytes on the file system of `dir`, or of its nearest ancestor that exists. */
async function freeBytesAt(
  dir: string,
  stats: (path: string) => Promise<FileSystemStats>,
): Promise<number> {
  for (let path = dir; ; path = dirname(path)) {
    try {
      const { bavail, bsize } = await stats(path);
      return bavail * bsize;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || dirname(path) === path) throw error;
    }
  }
}

/**
 * Refuses, with a `FreeSpaceError`, a write of `bytes` below `dir` that would leave less than
 * `FREE_SPACE_FLOOR_BYTES` free. `bytes` is 0 when the size is not known; then only the floor
 * itself must be free. `dir` does not have to exist yet.
 */
export async function checkFreeSpace(
  bytes: number,
  dir: string,
  deps: GuardDeps = {},
): Promise<void> {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError(`bytes must be a finite number that is not negative, got ${bytes}`);
  }
  const root = resolve(dir);
  const freeBytes = await freeBytesAt(root, deps.statfs ?? statfs);
  if (freeBytes - bytes < FREE_SPACE_FLOOR_BYTES) {
    throw new FreeSpaceError({
      dir: root,
      freeBytes,
      neededBytes: bytes,
      floorBytes: FREE_SPACE_FLOOR_BYTES,
    });
  }
}
