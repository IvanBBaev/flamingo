import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { canonicalSha256, type BenchRecord } from '@memfit/contracts';

export type ModelInfo = BenchRecord['model'];

const QUANT_PATTERN = /(?:^|[-_.])((?:I?Q\d+(?:_[A-Z0-9]+)*)|BF16|F16|F32)(?=[-_.]|$)/i;

/** Quantisation from a GGUF file name such as `qwen3-8b-Q4_K_M.gguf`, or `unknown`. */
export function parseQuant(file: string): string {
  const match = QUANT_PATTERN.exec(basename(file));
  return match?.[1]?.toUpperCase() ?? 'unknown';
}

/** Streamed SHA-256 of one file. */
export async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** One file of a model: where to read it, and its name relative to the model directory. */
export type ModelFile = {
  readonly file: string;
  readonly path: string;
  readonly sizeBytes: number;
};

/**
 * The files of a model, sorted by relative path; `directory` is false for a single file.
 * Links are followed. Inside a directory, names that start with a dot are left out: Finder and
 * engines keep their own state there. Throws, naming the path, on an empty directory, a link
 * cycle and anything that is neither a file nor a directory.
 */
export async function modelFiles(
  model: string,
): Promise<{ readonly directory: boolean; readonly files: readonly ModelFile[] }> {
  const root = await stat(model);
  if (root.isFile()) {
    return {
      directory: false,
      files: [{ file: model, path: basename(model), sizeBytes: root.size }],
    };
  }
  const files: ModelFile[] = [];
  const visit = async (file: string, path: string, parents: readonly string[]): Promise<void> => {
    const info = await stat(file);
    if (info.isFile()) {
      files.push({ file, path, sizeBytes: info.size });
      return;
    }
    if (!info.isDirectory()) throw new Error(`model is not a file or a directory: ${file}`);
    const real = await realpath(file);
    if (parents.includes(real)) throw new Error(`model directory has a link cycle: ${file}`);
    for (const name of await readdir(file)) {
      if (name.startsWith('.')) continue;
      await visit(join(file, name), path === '' ? name : `${path}/${name}`, [...parents, real]);
    }
  };
  await visit(model, '', []);
  if (files.length === 0) throw new Error(`model directory is empty: ${model}`);
  // By code unit, not by locale: the order is part of the digest.
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { directory: true, files };
}

/**
 * Name, size, SHA-256 and quantisation of the model. For a directory the size is the sum of its
 * files and the digest covers the sorted list of relative path, size and SHA-256 of each.
 */
export async function describeModel(model: string): Promise<ModelInfo> {
  const { directory, files } = await modelFiles(model);
  const entries: { path: string; sizeBytes: number; sha256: string }[] = [];
  for (const { file, path, sizeBytes } of files)
    entries.push({ path, sizeBytes, sha256: await fileSha256(file) });
  const [first] = entries;
  if (first === undefined) throw new Error(`model has no files: ${model}`);
  return {
    file: basename(model),
    sha256: directory ? canonicalSha256(entries) : first.sha256,
    sizeBytes: entries.reduce((sum, entry) => sum + entry.sizeBytes, 0),
    quant: parseQuant(model),
    // GGUF metadata is read by gguf-meta (W0-01); Phase 0 records leave the arch open.
    arch: 'unknown',
  };
}
