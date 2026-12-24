import { realpath, stat, symlink } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { ensureInside } from '../pull/files.ts';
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

/**
 * Puts a model of another tool into the store as a symbolic link to its real file. Nothing is
 * copied, and nothing in the other tool's directory changes. The same file again returns the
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
    await ensureInside(root, modelDir);
    if (!(await isRealDirectory(modelDir))) {
      throw new ImportError('unsafe-path', `refused ${modelDir}: it is not a real directory`);
    }
    const link = join(modelDir, file);
    try {
      await symlink(real, link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if ((await realpathOrNull(link)) !== real) {
        throw new ImportError(
          'exists',
          `${link} exists and is not a link to ${real}; remove the model '${id}' first`,
          { cause: error },
        );
      }
    }
    return describeModel(root, id, file);
  });
}
