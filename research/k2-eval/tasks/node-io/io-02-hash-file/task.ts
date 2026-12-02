import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, fn, rng, throwsErr, withTempDir } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-02-hash-file',
  title: 'SHA-256 of a file',
  category: 'node-io',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['hashFile'],
  signature: `export function hashFile(path: string): Promise<string>;`,
  prompt: `Implement \`hashFile(path)\`, which resolves with the SHA-256 digest of the file's exact
bytes as 64 lowercase hexadecimal characters. Use Node built-ins (\`node:crypto\`,
\`node:fs\`). The file may hold arbitrary binary data, including bytes that are not valid
UTF-8, and may be several megabytes. If the file cannot be read (for example it does not
exist), the returned promise rejects.`,
};

type HashFile = (path: string) => Promise<string>;

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export async function check(mod: CandidateModule): Promise<void> {
  const hashFile = fn<HashFile>(mod, 'hashFile');
  await withTempDir(async (dir) => {
    const empty = join(dir, 'empty.bin');
    await writeFile(empty, new Uint8Array());
    eq(
      await hashFile(empty),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      'empty file',
    );

    const text = join(dir, 'text.txt');
    await writeFile(text, 'memfit\n');
    eq(await hashFile(text), sha(Buffer.from('memfit\n')), 'text file');

    const binary = join(dir, 'binary.bin');
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0xc3, 0x28, 0x80, 0xe2, 0x82]);
    await writeFile(binary, bytes);
    eq(await hashFile(binary), sha(bytes), 'invalid UTF-8 bytes');

    const large = join(dir, 'large.bin');
    const next = rng(256);
    const big = new Uint8Array(2_000_000);
    for (let i = 0; i < big.length; i += 1) big[i] = Math.floor(next() * 256);
    await writeFile(large, big);
    eq(await hashFile(large), sha(big), 'large file');

    await throwsErr(() => hashFile(join(dir, 'missing.bin')), 'missing file');
  });
}
