// Near miss: classifies entries with stat, which follows symbolic links, so linked files and
// directories are listed as if they were real ones.
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (absolute: string, relative: string): Promise<void> => {
    for (const name of await readdir(absolute)) {
      const rel = relative === '' ? name : `${relative}/${name}`;
      const info = await stat(join(absolute, name)).catch(() => undefined);
      if (info === undefined) continue;
      if (info.isDirectory()) await walk(join(absolute, name), rel);
      else if (info.isFile()) out.push(rel);
    }
  };
  await walk(dir, '');
  return out.sort();
}
