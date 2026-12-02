import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, fn, throwsErr, withTempDir } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-07-list-files',
  title: 'Recursive file listing that ignores symlinks',
  category: 'node-io',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['listFiles'],
  signature: `export function listFiles(dir: string): Promise<string[]>;`,
  prompt: `Implement \`listFiles(dir)\` with \`node:fs/promises\`. It resolves with the paths of all
regular files under \`dir\`, at any depth, relative to \`dir\` and joined with \`/\` (for
example \`'src/app/main.ts'\`).

- Directories themselves are not listed, but their contents are (empty directories add
  nothing). Names starting with a dot are included like any other.
- Symbolic links are neither listed nor followed, whether they point to a file or to a
  directory.
- The result is sorted by the default JavaScript string order of the full relative paths
  (\`[...paths].sort()\`), not directory by directory.
- If \`dir\` does not exist, the promise rejects.`,
};

type ListFiles = (dir: string) => Promise<string[]>;

export async function check(mod: CandidateModule): Promise<void> {
  const listFiles = fn<ListFiles>(mod, 'listFiles');
  await withTempDir(async (dir) => {
    const empty = join(dir, 'empty');
    await mkdir(empty);
    eq(await listFiles(empty), [], 'empty directory');

    const root = join(dir, 'root');
    await mkdir(join(root, 'a', 'deep', 'er'), { recursive: true });
    await mkdir(join(root, 'B'));
    await mkdir(join(root, 'hollow'));
    await writeFile(join(root, 'a.txt'), 'x');
    await writeFile(join(root, 'a', 'x'), 'x');
    await writeFile(join(root, 'a', 'deep', 'er', 'leaf.md'), 'x');
    await writeFile(join(root, 'B', 'z'), 'x');
    await writeFile(join(root, '.hidden'), 'x');
    await writeFile(join(root, 'a-b'), 'x');
    await symlink(join(root, 'a.txt'), join(root, 'link-to-file'));
    await symlink(join(root, 'a'), join(root, 'link-to-dir'));
    await symlink(join(root, 'nowhere'), join(root, 'dangling'));
    eq(
      await listFiles(root),
      ['.hidden', 'B/z', 'a-b', 'a.txt', 'a/deep/er/leaf.md', 'a/x'],
      'listing',
    );
    eq(await listFiles(join(root, 'a')), ['deep/er/leaf.md', 'x'], 'subdirectory as root');
    await throwsErr(() => listFiles(join(dir, 'missing')), 'missing directory');
  });
}
