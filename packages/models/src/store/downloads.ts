import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { readSidecar } from '../pull/files.ts';
import { isModelId } from './entries.ts';
import { inStore } from './errors.ts';
import { PARTIAL_DIR, liveOwner, partialGroups } from './partials.ts';

/** A download in `<dir>/.partial`. */
export type Download = {
  readonly id: string;
  /** Name the file gets in the directory of the model. */
  readonly file: string;
  /** Path of the unfinished file; it may not exist yet while a pull starts. */
  readonly path: string;
  /** Bytes on disk so far. */
  readonly bytes: number;
  /** Size of the complete file; `null` when it is not known. */
  readonly sizeBytes: number | null;
  /** The running process that pulls it; `null` for an interrupted download. */
  readonly pid: number | null;
};

function urlFile(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
  } catch {
    return null;
  }
}

/**
 * Model id and file name from `<id>--<file>.part`. Both may contain `--`, so the URL in the
 * sidecar decides where to split; without it, the first `--` after a valid id does.
 */
function splitName(partial: string, url: string | null): { id: string; file: string } | null {
  const name = partial.slice(0, -'.part'.length);
  const file = url === null ? null : urlFile(url);
  if (file !== null && name.endsWith(`--${file}`)) {
    const id = name.slice(0, -`--${file}`.length);
    if (isModelId(id)) return { id, file };
  }
  for (let at = name.indexOf('--'); at !== -1; at = name.indexOf('--', at + 1)) {
    const id = name.slice(0, at);
    if (isModelId(id)) return { id, file: name.slice(at + 2) };
  }
  return null;
}

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await lstat(path)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Running pulls, with or without a file so far, and interrupted downloads that have one. */
async function downloads(root: string): Promise<Download[]> {
  const found: Download[] = [];
  for (const group of await partialGroups(root)) {
    const path = join(root, PARTIAL_DIR, group.name);
    const pid = await liveOwner(root, group);
    const bytes = await sizeOf(path);
    if (bytes === null && pid === null) continue;
    const sidecar = await readSidecar({ sidecar: `${path}.json` });
    const name = splitName(group.name, sidecar?.url ?? null);
    if (name === null) continue;
    found.push({ ...name, path, bytes: bytes ?? 0, sizeBytes: sidecar?.sizeBytes ?? null, pid });
  }
  return found;
}

/** The unfinished downloads in `dir`, sorted by name; `pid` tells which of them are running. */
export function listDownloads(dir: string): Promise<readonly Download[]> {
  const root = resolve(dir);
  return inStore(`list the downloads in ${root}`, () => downloads(root));
}

/** The downloads in `dir` that a running process holds. */
export async function pullsInProgress(
  dir: string,
): Promise<readonly (Download & { readonly pid: number })[]> {
  return (await listDownloads(dir)).flatMap((download) =>
    download.pid === null ? [] : [{ ...download, pid: download.pid }],
  );
}
