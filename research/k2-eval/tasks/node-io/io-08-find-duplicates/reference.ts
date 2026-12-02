import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function findDuplicates(dir: string): Promise<string[][]> {
  const byDigest = new Map<string, string[]>();
  const walk = async (absolute: string, relative: string): Promise<void> => {
    for (const entry of await readdir(absolute, { withFileTypes: true })) {
      const rel = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const path = join(absolute, entry.name);
      if (entry.isDirectory()) {
        await walk(path, rel);
      } else if (entry.isFile()) {
        const digest = createHash('sha256')
          .update(await readFile(path))
          .digest('hex');
        const group = byDigest.get(digest) ?? [];
        group.push(rel);
        byDigest.set(digest, group);
      }
    }
  };
  await walk(dir, '');
  return [...byDigest.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort())
    .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
}
