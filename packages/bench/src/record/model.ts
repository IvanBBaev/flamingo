import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { canonicalSha256, type BenchRecord, type GgufSummary } from '@memfit/contracts';
import { GgufError, memoryBreakdown, readGgufSummary } from '@memfit/gguf-meta';

export type ModelInfo = BenchRecord['model'];

/** The model as a record names it, and the GGUF summary its facts come from, if it has one. */
export type DescribedModel = ModelInfo & { readonly summary?: GgufSummary };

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

/** The value of `read`, or undefined when `@memfit/gguf-meta` refuses the file. */
async function known<T>(read: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof GgufError) return undefined;
    throw error;
  }
}

/**
 * Name, size and SHA-256 of the model, and what the header of a GGUF file says about it. For a
 * directory the size is the sum of its files and the digest covers the sorted list of relative
 * path, size and SHA-256 of each. A directory and a file that is not GGUF have no known facts;
 * the file name is never taken for one.
 */
export async function describeModel(model: string): Promise<DescribedModel> {
  const { directory, files } = await modelFiles(model);
  const entries: { path: string; sizeBytes: number; sha256: string }[] = [];
  for (const { file, path, sizeBytes } of files)
    entries.push({ path, sizeBytes, sha256: await fileSha256(file) });
  const [first] = entries;
  if (first === undefined) throw new Error(`model has no files: ${model}`);
  const summary = directory ? undefined : await known(() => readGgufSummary(model));
  return {
    file: basename(model),
    sha256: directory ? canonicalSha256(entries) : first.sha256,
    sizeBytes: entries.reduce((sum, entry) => sum + entry.sizeBytes, 0),
    quant: summary?.quantisation ?? 'unknown',
    arch: summary?.architecture ?? 'unknown',
    ...(summary === undefined ? {} : { experts: summary.experts, summary }),
  };
}

/** The model block of a record for a run at `ctx` tokens, with the memory estimate for it. */
export async function modelAtContext(
  { summary, ...model }: DescribedModel,
  ctx: number,
): Promise<ModelInfo> {
  if (summary === undefined) return model;
  const estimate = await known(() => memoryBreakdown(summary, ctx));
  return estimate === undefined ? model : { ...model, estimate };
}
