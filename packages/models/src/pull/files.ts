import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rm, stat, type FileHandle } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { catalogueEntrySchema } from '@memfit/contracts';
import { z } from 'zod';
import type { ModelSource } from '../catalogue/url.ts';
import { PullError } from './errors.ts';

/** Holds downloads that are not verified yet. No model id can have this name. */
const PARTIAL_DIR = '.partial';
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const HASH_CHUNK_BYTES = 1024 * 1024;

/** A strong entity tag; only these may be sent in `If-Range`. */
export const STRONG_ETAG = /^"[\x21\x23-\x7e]*"$/;

/** What a partial file belongs to. It is resumed only for the same URL, hash and size. */
const sidecarSchema = z.strictObject({
  url: z.string(),
  sha256: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  etag: z.string().regex(STRONG_ETAG).nullable(),
});
export type Sidecar = z.infer<typeof sidecarSchema>;

/** Every path one pull touches. */
export type PullPaths = {
  readonly root: string;
  readonly partialDir: string;
  readonly modelDir: string;
  readonly partial: string;
  readonly sidecar: string;
  readonly lock: string;
  readonly final: string;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs a file operation; a failure becomes a `PullError` that says what was attempted. */
export async function onDisk<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PullError) throw error;
    // O_NOFOLLOW reports a symlink as ELOOP.
    const code = (error as NodeJS.ErrnoException).code === 'ELOOP' ? 'unsafe-path' : 'io';
    throw new PullError(code, `cannot ${what}: ${message(error)}`, { cause: error });
  }
}

/**
 * The paths for one model. Refuses an id, a source or a file name that could name anything
 * but `<dir>/<id>/<file>`; callers may pass values that never went through the schema.
 */
export function pullPaths(dir: string, id: string, source: ModelSource): PullPaths {
  const shape = catalogueEntrySchema.shape;
  const refuse = (what: string, value: string): never => {
    throw new PullError('unsafe-path', `refused the ${what} ${JSON.stringify(value)}`);
  };
  if (!shape.id.safeParse(id).success) refuse('model id', id);
  if (!shape.source.shape.repo.safeParse(source.repo).success) refuse('repository', source.repo);
  if (!shape.source.shape.revision.safeParse(source.revision).success) {
    refuse('revision', source.revision);
  }
  const segments = source.file.split('/');
  const name = segments.at(-1) ?? '';
  if (
    segments.some((segment) => segment === '' || segment === '.' || segment === '..') ||
    /[\\\x00-\x1f\x7f]/.test(source.file) ||
    name.startsWith('.') ||
    !name.endsWith('.gguf')
  ) {
    refuse('model file', source.file);
  }
  const root = resolve(dir);
  const partialDir = join(root, PARTIAL_DIR);
  const modelDir = join(root, id);
  const partial = join(partialDir, `${id}--${name}.part`);
  return {
    root,
    partialDir,
    modelDir,
    partial,
    sidecar: `${partial}.json`,
    lock: `${partial}.lock`,
    final: join(modelDir, name),
  };
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Stats of a regular file, or `null` when nothing is there. Anything else is refused. */
export function regularFile(path: string): Promise<Stats | null> {
  return onDisk(`inspect ${path}`, async () => {
    const stats = await lstatOrNull(path);
    if (stats !== null && !stats.isFile()) {
      throw new PullError('unsafe-path', `refused ${path}: it is not a regular file`);
    }
    return stats;
  });
}

/** Refuses `dir` when it exists and is not a directory inside `root`. */
export function checkInside(root: string, dir: string): Promise<void> {
  return onDisk(`inspect ${dir}`, async () => {
    if ((await lstatOrNull(dir)) === null) return;
    let real: string;
    try {
      real = await realpath(dir);
    } catch (error) {
      throw new PullError('unsafe-path', `refused ${dir}: ${message(error)}`, { cause: error });
    }
    if (!real.startsWith(`${await realpath(root)}${sep}`) || !(await stat(real)).isDirectory()) {
      throw new PullError('unsafe-path', `refused ${dir}: it is not a directory inside ${root}`);
    }
  });
}

/** Creates `dir`, a direct child of `root`, for the user only, and checks where it leads. */
export async function ensureInside(root: string, dir: string): Promise<void> {
  await onDisk(`create ${dir}`, async () => {
    await mkdir(root, { recursive: true, mode: DIR_MODE });
    try {
      // Not recursive: that would create the target of a dangling symlink.
      await mkdir(dir, { mode: DIR_MODE });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  });
  await checkInside(root, dir);
}

/** Removes the partial file, then its sidecar. */
export function discardPartial(paths: PullPaths): Promise<void> {
  return onDisk(`remove ${paths.partial}`, async () => {
    await rm(paths.partial, { force: true });
    await rm(paths.sidecar, { force: true });
  });
}

/** Creates a file that must not exist yet, so nothing planted under the name is written to. */
export function createFile(path: string): Promise<FileHandle> {
  const { O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW } = constants;
  return open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, FILE_MODE);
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

/** The process a lock file names, or `null` when the file is gone or names none. */
async function lockOwner(path: string): Promise<number | null> {
  let text: string;
  try {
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
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/**
 * Takes the lock of one partial, so two pulls of the same file cannot write over each other.
 * The lock names its process; one left behind by a process that is gone is taken over.
 * Resolves to the function that releases it.
 */
export async function lockPartial(paths: PullPaths): Promise<() => Promise<void>> {
  await ensureInside(paths.root, paths.partialDir);
  return onDisk(`lock ${paths.partial}`, async () => {
    // Written under another name and linked into place: the lock never exists without its owner.
    const own = `${paths.lock}.${randomUUID()}`;
    const handle = await createFile(own);
    try {
      try {
        await handle.writeFile(`${process.pid}\n`);
      } finally {
        await handle.close();
      }
      for (let attempt = 0; ; attempt += 1) {
        try {
          await link(own, paths.lock);
          return () => rm(paths.lock, { force: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
        const owner = await lockOwner(paths.lock);
        if (owner !== null && alive(owner)) {
          throw new PullError(
            'busy',
            `process ${owner} is pulling this file; if it is not, remove ${paths.lock}`,
          );
        }
        if (attempt > 0) throw new PullError('busy', `cannot take the lock ${paths.lock}`);
        await rm(paths.lock, { force: true });
      }
    } finally {
      await rm(own, { force: true });
    }
  });
}

/** Replaces any earlier partial by an empty one, with its sidecar already on disk. */
export function startPartial(paths: PullPaths, sidecar: Sidecar): Promise<FileHandle> {
  return onDisk(`create ${paths.partial}`, async () => {
    await discardPartial(paths);
    const handle = await createFile(paths.sidecar);
    try {
      await handle.writeFile(`${JSON.stringify(sidecar)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return createFile(paths.partial);
  });
}

/** Opens the partial to continue at `offset`, which must still be its size. */
export function continuePartial(paths: PullPaths, offset: number): Promise<FileHandle> {
  return onDisk(`open ${paths.partial}`, async () => {
    const handle = await open(paths.partial, constants.O_WRONLY | constants.O_NOFOLLOW);
    const { size } = await handle.stat();
    if (size !== offset) {
      await handle.close();
      throw new PullError('io', `${paths.partial} changed during the pull`);
    }
    return handle;
  });
}

/** The sidecar on disk, or `null` when it is missing or not one memfit wrote. */
export async function readSidecar(paths: Pick<PullPaths, 'sidecar'>): Promise<Sidecar | null> {
  if ((await regularFile(paths.sidecar)) === null) return null;
  const text = await onDisk(`read ${paths.sidecar}`, async () => {
    const handle = await open(paths.sidecar, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  });
  try {
    return sidecarSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** sha256 of the file as it is on disk. */
export function hashFile(path: string, signal?: AbortSignal): Promise<string> {
  return onDisk(`read ${path}`, async () => {
    const hash = createHash('sha256');
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const buffer = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
      for (;;) {
        if (signal?.aborted) {
          throw new PullError('interrupted', `stopped while verifying ${path}`, {
            bytesOnDisk: (await handle.stat()).size,
          });
        }
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) return hash.digest('hex');
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
  });
}
