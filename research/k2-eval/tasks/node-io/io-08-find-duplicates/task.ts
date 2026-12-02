import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, fn, withTempDir } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-08-find-duplicates',
  title: 'Group files with identical content',
  category: 'node-io',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['findDuplicates'],
  signature: `export function findDuplicates(dir: string): Promise<string[][]>;`,
  prompt: `Implement \`findDuplicates(dir)\` with Node built-ins. It looks at every regular file under
\`dir\`, at any depth, and resolves with groups of files whose contents are byte-for-byte
identical.

- Paths are relative to \`dir\` and joined with \`/\` (for example \`'docs/a.txt'\`).
- Symbolic links are neither considered nor followed.
- Only groups with at least two files are returned. Empty files count: two empty files are
  duplicates of each other.
- Files that merely have the same size are not duplicates unless their bytes match.
- Each group is sorted by the default JavaScript string order; the groups are sorted by
  their first path in the same order.
- With no duplicates the result is \`[]\`.`,
};

type FindDuplicates = (dir: string) => Promise<string[][]>;

export async function check(mod: CandidateModule): Promise<void> {
  const findDuplicates = fn<FindDuplicates>(mod, 'findDuplicates');
  await withTempDir(async (dir) => {
    const none = join(dir, 'none');
    await mkdir(none);
    await writeFile(join(none, 'one'), 'abc');
    await writeFile(join(none, 'two'), 'abd');
    eq(await findDuplicates(none), [], 'same size, different bytes');

    const root = join(dir, 'root');
    await mkdir(join(root, 'docs', 'old'), { recursive: true });
    await mkdir(join(root, 'img'));
    await writeFile(join(root, 'readme.md'), 'hello');
    await writeFile(join(root, 'docs', 'copy.md'), 'hello');
    await writeFile(join(root, 'docs', 'old', 'readme.md'), 'hello');
    await writeFile(join(root, 'docs', 'other.md'), 'jello');
    await writeFile(join(root, 'img', 'a.bin'), new Uint8Array([0, 1, 2, 255]));
    await writeFile(join(root, 'b.bin'), new Uint8Array([0, 1, 2, 255]));
    await writeFile(join(root, 'img', 'c.bin'), new Uint8Array([0, 1, 2, 254]));
    await writeFile(join(root, 'empty-1'), '');
    await writeFile(join(root, 'img', 'empty-2'), '');
    await writeFile(join(root, 'unique.txt'), 'only one of these');
    await symlink(join(root, 'unique.txt'), join(root, 'link-to-unique'));
    await symlink(join(root, 'docs'), join(root, 'link-to-docs'));
    eq(
      await findDuplicates(root),
      [
        ['b.bin', 'img/a.bin'],
        ['docs/copy.md', 'docs/old/readme.md', 'readme.md'],
        ['empty-1', 'img/empty-2'],
      ],
      'groups',
    );
  });
}
