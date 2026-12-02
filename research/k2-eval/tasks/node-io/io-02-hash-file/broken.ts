// Near miss: reads the file as a UTF-8 string, so invalid byte sequences are replaced before
// hashing.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export async function hashFile(path: string): Promise<string> {
  const text = await readFile(path, 'utf8');
  return createHash('sha256').update(text).digest('hex');
}
