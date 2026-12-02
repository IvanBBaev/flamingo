import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, fn, randInt, rng, withTempDir } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-10-rotating-log',
  title: 'Append to a size-capped log with numbered rotation',
  category: 'node-io',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['appendRotating'],
  signature: `export function appendRotating(
  file: string,
  line: string,
  maxBytes: number,
  keep: number,
): Promise<void>;`,
  prompt: `Implement \`appendRotating(file, line, maxBytes, keep)\` with \`node:fs/promises\`. It appends
\`line + '\\n'\` (UTF-8) to the log file \`file\`, rotating old content into numbered files
\`file.1\` (newest) up to \`file.<keep>\` (oldest). The directory of \`file\` exists;
\`maxBytes\` is a positive integer and \`keep\` a non-negative integer. Calls are never
concurrent.

1. Let \`size\` be the current size of \`file\` in bytes (0 if it does not exist) and
   \`bytes\` the UTF-8 byte length of \`line + '\\n'\`.
2. If \`size > 0\` and \`size + bytes > maxBytes\`, rotate first:
   - if \`keep\` is 0, delete \`file\`;
   - otherwise delete \`file.<keep>\` if it exists, then for \`i\` from \`keep - 1\` down to 1
     rename \`file.<i>\` to \`file.<i+1>\` if it exists (missing numbers are skipped, never
     filled in), and finally rename \`file\` to \`file.1\`.
3. Append the data to \`file\` (creating it if needed). A line longer than \`maxBytes\` is
   still written, alone, into the fresh file.

No other files are created or touched.`,
};

type Append = (file: string, line: string, maxBytes: number, keep: number) => Promise<void>;

/** In-memory oracle over file name -> content. */
function simulate(
  files: Map<string, string>,
  base: string,
  line: string,
  max: number,
  keep: number,
): void {
  const data = `${line}\n`;
  const size = Buffer.byteLength(files.get(base) ?? '');
  if (size > 0 && size + Buffer.byteLength(data) > max) {
    if (keep === 0) {
      files.delete(base);
    } else {
      files.delete(`${base}.${keep}`);
      for (let i = keep - 1; i >= 1; i -= 1) {
        const moved = files.get(`${base}.${i}`);
        if (moved !== undefined) {
          files.set(`${base}.${i + 1}`, moved);
          files.delete(`${base}.${i}`);
        }
      }
      const current = files.get(base);
      if (current !== undefined) files.set(`${base}.1`, current);
      files.delete(base);
    }
  }
  files.set(base, (files.get(base) ?? '') + data);
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(dir)).sort())
    out[name] = await readFile(join(dir, name), 'utf8');
  return out;
}

const sorted = (files: Map<string, string>): Record<string, string> =>
  Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)));

export async function check(mod: CandidateModule): Promise<void> {
  const appendRotating = fn<Append>(mod, 'appendRotating');
  await withTempDir(async (dir) => {
    const file = join(dir, 'app.log');
    await appendRotating(file, 'l001', 10, 3);
    await appendRotating(file, 'l002', 10, 3);
    eq(await snapshot(dir), { 'app.log': 'l001\nl002\n' }, 'exactly at the limit');
    await appendRotating(file, 'l003', 10, 3);
    eq(await snapshot(dir), { 'app.log': 'l003\n', 'app.log.1': 'l001\nl002\n' }, 'first rotation');
    await appendRotating(file, 'éé', 10, 3);
    await appendRotating(file, 'x', 10, 3);
    eq(
      await snapshot(dir),
      { 'app.log': 'x\n', 'app.log.1': 'l003\néé\n', 'app.log.2': 'l001\nl002\n' },
      'byte length counts UTF-8',
    );
    await appendRotating(file, 'a-very-long-line', 10, 3);
    await appendRotating(file, 'y', 10, 3);
    eq(
      await snapshot(dir),
      {
        'app.log': 'y\n',
        'app.log.1': 'a-very-long-line\n',
        'app.log.2': 'x\n',
        'app.log.3': 'l003\néé\n',
      },
      'long line and full chain',
    );
    await appendRotating(file, 'zzzzzzzzz', 10, 3);
    eq((await snapshot(dir))['app.log.3'], 'x\n', 'oldest file dropped');
  });

  await withTempDir(async (dir) => {
    const file = join(dir, 'gap.log');
    await writeFile(`${file}.2`, 'two\n');
    await writeFile(file, '0123456789');
    await appendRotating(file, 'new', 10, 3);
    eq(
      await snapshot(dir),
      { 'gap.log': 'new\n', 'gap.log.1': '0123456789', 'gap.log.3': 'two\n' },
      'gaps are kept',
    );
  });

  await withTempDir(async (dir) => {
    const file = join(dir, 'zero.log');
    await appendRotating(file, 'aaaa', 6, 0);
    await appendRotating(file, 'bbbb', 6, 0);
    eq(await snapshot(dir), { 'zero.log': 'bbbb\n' }, 'keep 0 just truncates');
  });

  await withTempDir(async (dir) => {
    const file = join(dir, 'r.log');
    const next = rng(2024);
    const files = new Map<string, string>();
    for (let step = 0; step < 120; step += 1) {
      const line = 'abcdefgh'.slice(0, randInt(next, 0, 8));
      await appendRotating(file, line, 16, 4);
      simulate(files, 'r.log', line, 16, 4);
      eq(await snapshot(dir), sorted(files), `random step ${step}`);
    }
  });
}
