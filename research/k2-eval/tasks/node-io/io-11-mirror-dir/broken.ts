// Near miss: removes stray dst entries only at the top level, never inside subdirectories.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';

type Kind = 'file' | 'dir' | 'other';
type Result = { copied: string[]; deleted: string[] };

const kindOf = (entry: Dirent): Kind =>
  entry.isFile() ? 'file' : entry.isDirectory() ? 'dir' : 'other';

async function sameBytes(path: string, data: Buffer): Promise<boolean> {
  try {
    return (await readFile(path)).equals(data);
  } catch {
    return false;
  }
}

async function sync(src: string, dst: string, rel: string, out: Result): Promise<void> {
  const wanted = new Map<string, Kind>();
  for (const entry of await readdir(src, { withFileTypes: true })) {
    const kind = kindOf(entry);
    if (kind !== 'other') wanted.set(entry.name, kind);
  }
  const present = new Map<string, Kind>();
  for (const entry of await readdir(dst, { withFileTypes: true })) {
    const kind = kindOf(entry);
    if (wanted.get(entry.name) === kind) {
      present.set(entry.name, kind);
    } else if (rel === '') {
      await rm(join(dst, entry.name), { recursive: true, force: true });
      out.deleted.push(entry.name);
    }
  }
  for (const [name, kind] of wanted) {
    const path = rel === '' ? name : `${rel}/${name}`;
    const from = join(src, name);
    const to = join(dst, name);
    if (kind === 'dir') {
      await mkdir(to, { recursive: true });
      await sync(from, to, path, out);
    } else {
      const data = await readFile(from);
      if (present.get(name) === 'file' && (await sameBytes(to, data))) continue;
      await writeFile(to, data);
      out.copied.push(path);
    }
  }
}

export async function mirrorDir(src: string, dst: string): Promise<Result> {
  await mkdir(dst, { recursive: true });
  const out: Result = { copied: [], deleted: [] };
  await sync(src, dst, '', out);
  out.copied.sort();
  out.deleted.sort();
  return out;
}
