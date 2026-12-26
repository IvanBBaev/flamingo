import { lstat, realpath, stat, symlink } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { checkInside, ensureInside, hashFile } from '../pull/files.ts';
import { readDigest, writeDigest } from '../store/digest.ts';
import { isRealDirectory } from '../store/entries.ts';
import { describeModel, type StoredModel } from '../store/store.ts';
import { ImportError, inImport } from './errors.ts';
import type { ImportCandidate } from './find.ts';
import { sourceLayout } from './sources.ts';

const MAX_SLUG_LENGTH = 120;
/** Ends in `.gguf`, does not start with a dot, has no control character. */
const SAFE_FILE_NAME = /^[^.\x00-\x1f\x7f][^\x00-\x1f\x7f]*\.gguf$/;

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '');
}

async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code)) return null;
    throw error;
  }
}

/** True when `link` leads to `real`, false when nothing is there; anything else is refused. */
async function isLinked(link: string, real: string, id: string): Promise<boolean> {
  try {
    await lstat(link);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  if ((await realpathOrNull(link)) === real) return true;
  throw new ImportError(
    'exists',
    `${link} exists and is not a link to ${real}; remove the model '${id}' first`,
  );
}

/**
 * Puts a model of another tool into the store as a symbolic link to its real file. Nothing is
 * copied, and nothing in the other tool's directory changes. The whole file is read once: its
 * digest is recorded next to the link, for `verifyModels`. The same file again returns the
 * entry it already has; an entry of that name that is something else is refused.
 */
export function importModel(
  candidate: Pick<ImportCandidate, 'source' | 'name' | 'path'>,
  options: { readonly dir: string },
): Promise<StoredModel> {
  const { source, name, path } = candidate;
  const root = resolve(options.dir);
  return inImport(`import ${path}`, async () => {
    sourceLayout(source);
    const slug = slugOf(name.replace(/\.gguf$/i, ''));
    if (slug === '') {
      throw new ImportError('unsafe-path', `cannot make a model id from ${JSON.stringify(name)}`);
    }
    const real = await realpathOrNull(path);
    if (real === null || !(await stat(real)).isFile()) {
      throw new ImportError('not-found', `${path} is not a file`);
    }
    const realRoot = await realpathOrNull(root);
    if (realRoot !== null && real.startsWith(`${realRoot}${sep}`)) {
      throw new ImportError('unsafe-path', `refused ${path}: it is already inside ${root}`);
    }

    const id = `${source}-${slug}`;
    // The source's own file name when it is one `pull` could have written.
    const file = SAFE_FILE_NAME.test(basename(path)) ? basename(path) : `${slug}.gguf`;
    const modelDir = join(root, id);
    const link = join(modelDir, file);
    await checkInside(root, modelDir);
    // A recorded digest stays: a new one would hide that the file changed since then.
    const linked = await isLinked(link, real, id);
    const recorded = linked ? await readDigest(link) : null;
    // Hashed before anything is created: that takes long, and an interrupted import leaves
    // neither an empty directory nor a model without a digest.
    const sha256 = recorded ?? (await hashFile(real));
    await ensureInside(root, modelDir);
    if (!(await isRealDirectory(modelDir))) {
      throw new ImportError('unsafe-path', `refused ${modelDir}: it is not a real directory`);
    }
    if (!linked) await symlink(real, link);
    if (recorded === null) await writeDigest(link, sha256);
    return describeModel(root, id, file);
  });
}
