// Near miss: groups files by size only and never compares their bytes.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function findDuplicates(dir: string): Promise<string[][]> {
  const bySize = new Map<number, string[]>();
  const walk = async (absolute: string, relative: string): Promise<void> => {
    for (const entry of await readdir(absolute, { withFileTypes: true })) {
      const rel = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const path = join(absolute, entry.name);
      if (entry.isDirectory()) {
        await walk(path, rel);
      } else if (entry.isFile()) {
        const { size } = await stat(path);
        const group = bySize.get(size) ?? [];
        group.push(rel);
        bySize.set(size, group);
      }
    }
  };
  await walk(dir, '');
  return [...bySize.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort())
    .sort((a, b) => ((a[0] ?? '') < (b[0] ?? '') ? -1 : 1));
}
