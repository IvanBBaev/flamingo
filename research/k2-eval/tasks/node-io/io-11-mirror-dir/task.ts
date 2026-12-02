import {
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { eq, fn, withTempDir } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-11-mirror-dir',
  title: 'Mirror a directory tree, rewriting only what changed',
  category: 'node-io',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['mirrorDir'],
  signature: `export function mirrorDir(
  src: string,
  dst: string,
): Promise<{ copied: string[]; deleted: string[] }>;`,
  prompt: `Implement \`mirrorDir(src, dst)\` with \`node:fs/promises\`. It makes the directory \`dst\`
an exact mirror of the directory \`src\` and reports what it changed. \`src\` exists; the parent of
\`dst\` exists, \`dst\` itself may not (then create it). Neither is inside the other.

Only regular files and directories of \`src\` count; symbolic links (and anything else) in
\`src\` are ignored as if absent. Symbolic links are never followed, in \`src\` or \`dst\`.

At every relative path:
- If \`src\` has a directory there, \`dst\` must have a directory there (create it if needed,
  also when it stays empty).
- If \`src\` has a regular file there and \`dst\` has a regular file with exactly the same
  bytes, leave the \`dst\` file untouched (do not write it at all). Otherwise write the bytes of
  the \`src\` file there.
- Any entry of \`dst\` with no entry of the same type in \`src\` (a file, directory, symbolic
  link or anything else) is removed first; a directory is removed with all its contents. Type
  means regular file, directory, or other. A removed entry whose path is then needed is
  recreated as described above.

Resolve with \`{ copied, deleted }\`:
- \`copied\`: relative paths of the files written.
- \`deleted\`: relative paths of the removed \`dst\` entries; for a removed directory only the
  directory itself is listed, not its contents.
Relative paths use \`/\` as separator, and both arrays are sorted with the default
\`Array.prototype.sort()\` order. Directories created in \`dst\` are not listed.`,
};

type Result = { copied: string[]; deleted: string[] };
type Mirror = (src: string, dst: string) => Promise<Result>;

/** Relative path -> 'dir', 'link' or 'file:<hex bytes>', without following links. */
async function tree(
  root: string,
  rel = '',
  out: Record<string, string> = {},
): Promise<Record<string, string>> {
  for (const name of (await readdir(join(root, rel))).sort()) {
    const path = rel === '' ? name : `${rel}/${name}`;
    const info = await lstat(join(root, path));
    if (info.isDirectory()) {
      out[path] = 'dir';
      await tree(root, path, out);
    } else if (info.isFile()) {
      out[path] = `file:${(await readFile(join(root, path))).toString('hex')}`;
    } else {
      out[path] = 'link';
    }
  }
  return out;
}

const hex = (text: string): string => `file:${Buffer.from(text).toString('hex')}`;

export async function check(mod: CandidateModule): Promise<void> {
  const mirrorDir = fn<Mirror>(mod, 'mirrorDir');
  await withTempDir(async (root) => {
    const src = join(root, 'src');
    const dst = join(root, 'dst');
    const outside = join(root, 'outside.txt');
    const old = new Date(Date.UTC(2001, 0, 1));
    await writeFile(outside, 'linked');

    await mkdir(join(src, 'sub', 'deep'), { recursive: true });
    await mkdir(join(src, 'empty'));
    await mkdir(join(src, 'conflict2'));
    await writeFile(join(src, 'a.txt'), 'alpha');
    await writeFile(join(src, 'same.txt'), 'same');
    await writeFile(join(src, 'size.txt'), 'abcd');
    await writeFile(join(src, 'sub', 'b.txt'), 'beta');
    await writeFile(join(src, 'sub', 'keep.txt'), 'keep');
    await writeFile(join(src, 'sub', 'deep', 'c.bin'), Uint8Array.of(0, 255, 1));
    await writeFile(join(src, 'conflict1'), 'was a directory');
    await writeFile(join(src, 'conflict2', 'd.txt'), 'delta');
    await writeFile(join(src, 'linked.txt'), 'linked');
    await symlink(outside, join(src, 'link-in-src'));

    await mkdir(join(dst, 'sub'), { recursive: true });
    await mkdir(join(dst, 'old', 'nested'), { recursive: true });
    await mkdir(join(dst, 'conflict1'));
    await writeFile(join(dst, 'same.txt'), 'same');
    await utimes(join(dst, 'same.txt'), old, old);
    await writeFile(join(dst, 'size.txt'), 'wxyz');
    await writeFile(join(dst, 'sub', 'keep.txt'), 'keep');
    await utimes(join(dst, 'sub', 'keep.txt'), old, old);
    await writeFile(join(dst, 'sub', 'extra.txt'), 'x');
    await writeFile(join(dst, 'old', 'nested', 'f.txt'), 'f');
    await writeFile(join(dst, 'top-extra.txt'), 'extra');
    await writeFile(join(dst, 'conflict1', 'x.txt'), 'x');
    await writeFile(join(dst, 'conflict2'), 'was a file');
    await symlink(outside, join(dst, 'linked.txt'));
    await symlink(join(root, 'nowhere'), join(dst, 'ghost'));

    const first = await mirrorDir(src, dst);
    eq(
      first,
      {
        copied: [
          'a.txt',
          'size.txt',
          'sub/b.txt',
          'sub/deep/c.bin',
          'conflict1',
          'conflict2/d.txt',
          'linked.txt',
        ].sort(),
        deleted: [
          'sub/extra.txt',
          'old',
          'top-extra.txt',
          'conflict1',
          'conflict2',
          'linked.txt',
          'ghost',
        ].sort(),
      },
      'first mirror',
    );
    const expectedTree = {
      'a.txt': hex('alpha'),
      conflict1: hex('was a directory'),
      conflict2: 'dir',
      'conflict2/d.txt': hex('delta'),
      empty: 'dir',
      'linked.txt': hex('linked'),
      'same.txt': hex('same'),
      'size.txt': hex('abcd'),
      sub: 'dir',
      'sub/b.txt': hex('beta'),
      'sub/deep': 'dir',
      'sub/deep/c.bin': 'file:00ff01',
      'sub/keep.txt': hex('keep'),
    };
    eq(await tree(dst), expectedTree, 'dst tree');
    eq((await stat(join(dst, 'same.txt'))).mtimeMs, old.getTime(), 'unchanged file not rewritten');
    eq((await stat(join(dst, 'sub', 'keep.txt'))).mtimeMs, old.getTime(), 'nested unchanged file');
    eq(await readFile(outside, 'utf8'), 'linked', 'link target untouched');

    eq(await mirrorDir(src, dst), { copied: [], deleted: [] }, 'second mirror is a no-op');

    const fresh = join(root, 'fresh');
    const third = await mirrorDir(src, fresh);
    eq(third.deleted, [], 'fresh: nothing deleted');
    eq(
      third.copied,
      Object.keys(expectedTree)
        .filter((k) => k !== 'conflict2' && k !== 'empty' && k !== 'sub' && k !== 'sub/deep')
        .sort(),
      'fresh: copied',
    );
    eq(await tree(fresh), expectedTree, 'fresh tree');
  });
}
