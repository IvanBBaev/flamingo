// Near miss: shifts the numbered files in ascending order, so file.1 overwrites file.2 first.
import { appendFile, rename, rm, stat } from 'node:fs/promises';

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

async function renameIfExists(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function appendRotating(
  file: string,
  line: string,
  maxBytes: number,
  keep: number,
): Promise<void> {
  const data = `${line}\n`;
  const size = await sizeOf(file);
  if (size > 0 && size + Buffer.byteLength(data) > maxBytes) {
    if (keep === 0) {
      await rm(file, { force: true });
    } else {
      await rm(`${file}.${keep}`, { force: true });
      for (let i = 1; i <= keep - 1; i += 1) {
        await renameIfExists(`${file}.${i}`, `${file}.${i + 1}`);
      }
      await rename(file, `${file}.1`);
    }
  }
  await appendFile(file, data);
}
