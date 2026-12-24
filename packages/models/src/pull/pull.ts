import { rename, rm, type FileHandle } from 'node:fs/promises';
import { NetRefusedError, type NetClient, type NetResponseHead } from '@memfit/net';
import { modelUrl, type ModelSource } from '../catalogue/url.ts';
import { PullError } from './errors.ts';
import {
  STRONG_ETAG,
  checkInside,
  continuePartial,
  discardPartial,
  ensureInside,
  hashFile,
  lockPartial,
  onDisk,
  pullPaths,
  readSidecar,
  regularFile,
  startPartial,
  type PullPaths,
  type Sidecar,
} from './files.ts';

/** What to download. A catalogue entry is one; an unverified model has no hash or size. */
export type PullTarget = {
  readonly id: string;
  readonly source: ModelSource;
  /** Expected sha256, hex. */
  readonly sha256?: string;
  readonly sizeBytes?: number;
};

export type PullOptions = {
  /** The models directory; created when it does not exist. */
  readonly dir: string;
  readonly client: NetClient;
  /** Default `MODEL_HOST`. */
  readonly baseUrl?: string;
  readonly signal?: AbortSignal;
  /** Called after each write with the bytes on disk and the file size, if it is known. */
  readonly onProgress?: (doneBytes: number, totalBytes: number | null) => void;
  /**
   * Called once, before the first byte is written, with the bytes still to write (0 when the
   * server does not say). A rejection stops the pull and is thrown unchanged.
   */
  readonly guard?: (bytesToWrite: number, dir: string) => Promise<void>;
};

export type PullResult = {
  readonly path: string;
  readonly bytes: number;
  /** sha256 of the file on disk. */
  readonly sha256: string;
  /** Bytes an earlier attempt had left and this one kept; `null` when there were none. */
  readonly resumedFrom: number | null;
  /** True when `sha256` was compared with an expected hash. */
  readonly verified: boolean;
};

type Resume = { readonly offset: number; readonly etag: string | null };
type Transfer = { readonly start: number; readonly total: number | null };

const FROM_START: Resume = { offset: 0, etag: null };

/** The partial to continue. One that belongs to another file, or to no known file, is removed. */
async function findPartial(paths: PullPaths, want: Sidecar): Promise<Resume> {
  const partial = await regularFile(paths.partial);
  const sidecar = await readSidecar(paths);
  if (partial === null && sidecar === null) return FROM_START;
  if (
    partial !== null &&
    partial.size > 0 &&
    (want.sizeBytes === null || partial.size <= want.sizeBytes) &&
    sidecar?.url === want.url &&
    sidecar.sha256 === want.sha256 &&
    sidecar.sizeBytes === want.sizeBytes
  ) {
    return { offset: partial.size, etag: sidecar.etag };
  }
  await discardPartial(paths);
  return FROM_START;
}

/** Where the body goes and how large the file is, or a `PullError` for an unusable response. */
function planTransfer(head: NetResponseHead, resume: Resume, expected: number | null): Transfer {
  let transfer: Transfer;
  if (head.status === 200) {
    const length = head.headers.get('content-length');
    transfer = { start: 0, total: length !== null && /^\d+$/.test(length) ? Number(length) : null };
  } else if (head.status === 206 && resume.offset > 0) {
    const range = head.headers.get('content-range') ?? '';
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(range);
    const total = Number(match?.[3]);
    if (!match || Number(match[1]) !== resume.offset || Number(match[2]) !== total - 1) {
      throw new PullError(
        'http',
        `asked for the bytes from ${resume.offset}, the server answered "${range}"`,
      );
    }
    transfer = { start: resume.offset, total };
  } else {
    throw new PullError('http', `the server answered HTTP ${head.status}`);
  }
  if (expected === null) return transfer;
  if (transfer.total !== null && transfer.total !== expected) {
    throw new PullError(
      'size-mismatch',
      `expected a file of ${expected} bytes, the server has ${transfer.total}`,
    );
  }
  return { ...transfer, total: expected };
}

async function writeAll(handle: FileHandle, chunk: Uint8Array, position: number): Promise<void> {
  let done = 0;
  while (done < chunk.byteLength) {
    const { bytesWritten } = await handle.write(
      chunk,
      done,
      chunk.byteLength - done,
      position + done,
    );
    done += bytesWritten;
  }
}

/**
 * One request. Resolves when the whole file is in the partial, to the number of earlier bytes
 * that were kept (0 when the server sent the file from the start), or to `restart` when the
 * server has nothing at the offset asked for (416).
 */
async function download(
  paths: PullPaths,
  want: Sidecar,
  resume: Resume,
  options: PullOptions,
): Promise<number | 'restart'> {
  let transfer: Transfer | undefined;
  let handle: FileHandle | undefined;
  let position = 0;
  let restart = false;
  // `net` wraps what `receive` and the sink throw; the original error is kept here.
  let failure: { readonly error: unknown } | undefined;

  const receive = (head: NetResponseHead): ((chunk: Uint8Array) => Promise<void>) => {
    if (head.status === 416 && resume.offset > 0) {
      restart = true;
      throw new Error('range not satisfiable');
    }
    let plan: Transfer;
    try {
      plan = planTransfer(head, resume, want.sizeBytes);
    } catch (error) {
      failure = { error };
      throw error;
    }
    transfer = plan;
    position = plan.start;

    const openPartial = async (): Promise<FileHandle> => {
      await options.guard?.(plan.total === null ? 0 : plan.total - plan.start, paths.root);
      await ensureInside(paths.root, paths.partialDir);
      if (plan.start > 0) return continuePartial(paths, plan.start);
      const etag = head.headers.get('etag');
      return startPartial(paths, {
        ...want,
        etag: etag !== null && STRONG_ETAG.test(etag) ? etag : null,
      });
    };
    return async (chunk) => {
      try {
        if (plan.total !== null && position + chunk.byteLength > plan.total) {
          throw new PullError(
            'size-mismatch',
            `the server sent more than the ${plan.total} bytes of the file`,
          );
        }
        const file = (handle ??= await openPartial());
        await onDisk(`write ${paths.partial}`, () => writeAll(file, chunk, position));
        position += chunk.byteLength;
        options.onProgress?.(position, plan.total);
      } catch (error) {
        failure = { error };
        throw error;
      }
    };
  };

  let requestError: unknown;
  try {
    await options.client.request({
      url: want.url,
      purpose: 'model-download',
      method: 'GET',
      headers: {
        ...(resume.offset > 0 ? { range: `bytes=${resume.offset}-` } : {}),
        ...(resume.offset > 0 && resume.etag !== null ? { 'if-range': resume.etag } : {}),
      },
      receive,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    requestError = error;
  }
  const written = handle;
  if (written !== undefined) {
    try {
      await onDisk(`write ${paths.partial}`, async () => {
        try {
          await written.sync();
        } finally {
          await written.close();
        }
      });
    } catch (error) {
      failure ??= { error };
    }
  }

  if (failure !== undefined) {
    // More bytes than the file has: what was written is not the start of the right file.
    if (written && failure.error instanceof PullError && failure.error.code === 'size-mismatch') {
      await discardPartial(paths);
    }
    throw failure.error;
  }
  if (restart) return 'restart';
  if (requestError instanceof NetRefusedError) throw requestError;
  const total = transfer?.total ?? null;
  if (requestError === undefined && (total === null || position === total)) {
    if (position > 0) return transfer?.start ?? 0;
    throw new PullError('size-mismatch', 'the server sent an empty file');
  }
  const bytesOnDisk = (await regularFile(paths.partial))?.size ?? 0;
  const why = requestError instanceof Error ? requestError.message : 'the response ended early';
  throw new PullError('interrupted', `stopped with ${bytesOnDisk} bytes on disk: ${why}`, {
    cause: requestError,
    bytesOnDisk,
  });
}

/**
 * Downloads one model into `<dir>/<id>/<file name>` and verifies it. The file gets its final
 * name only after the sha256 of what is on disk matched (or was computed, when none is
 * expected); until then it is in `<dir>/.partial/`. An interrupted pull keeps the partial, and
 * the next call for the same file continues it. A file that already has the final name is
 * verified and returned without a network call; it is never overwritten. One process at a
 * time works on a file: a second pull of it fails with `busy`.
 *
 * Throws `PullError`, or the `NetRefusedError` of `net` unchanged when the call was refused.
 */
export async function pullModel(target: PullTarget, options: PullOptions): Promise<PullResult> {
  const { signal } = options;
  const paths = pullPaths(options.dir, target.id, target.source);
  const expected = target.sha256?.toLowerCase() ?? null;
  const sizeBytes = target.sizeBytes ?? null;
  const verified = expected !== null;
  await checkInside(paths.root, paths.modelDir);
  await checkInside(paths.root, paths.partialDir);

  const present = await regularFile(paths.final);
  if (present !== null) {
    const sha256 = await hashFile(paths.final, signal);
    if (verified ? sha256 !== expected : sizeBytes !== null && present.size !== sizeBytes) {
      throw new PullError(
        'exists-mismatch',
        `${paths.final} exists and is not the expected file (sha256 ${sha256}); move it away first`,
      );
    }
    return { path: paths.final, bytes: present.size, sha256, resumedFrom: null, verified };
  }

  const url = modelUrl(target.source, options.baseUrl);
  const want: Sidecar = { url, sha256: expected, sizeBytes, etag: null };
  const unlock = await lockPartial(paths);
  try {
    const resume = await findPartial(paths, want);
    let kept: number | 'restart' = resume.offset;
    // A complete partial needs only the verification an earlier attempt did not reach.
    if (sizeBytes === null || resume.offset < sizeBytes) {
      kept = await download(paths, want, resume, options);
      if (kept === 'restart') {
        await discardPartial(paths);
        kept = await download(paths, want, FROM_START, options);
      }
    }

    const bytes = (await regularFile(paths.partial))?.size ?? 0;
    if (sizeBytes !== null && bytes !== sizeBytes) {
      await discardPartial(paths);
      throw new PullError(
        'size-mismatch',
        `the download has ${bytes} bytes on disk, expected ${sizeBytes}; it was deleted`,
      );
    }
    const sha256 = await hashFile(paths.partial, signal);
    if (verified && sha256 !== expected) {
      await discardPartial(paths);
      throw new PullError(
        'sha-mismatch',
        `the downloaded file has sha256 ${sha256}, expected ${expected}; it was deleted`,
      );
    }
    await ensureInside(paths.root, paths.modelDir);
    if ((await regularFile(paths.final)) !== null) {
      if ((await hashFile(paths.final, signal)) !== sha256) {
        throw new PullError(
          'exists-mismatch',
          `${paths.final} appeared during the pull and is another file; it was not replaced`,
        );
      }
      await discardPartial(paths);
    } else {
      await onDisk(`move the download to ${paths.final}`, async () => {
        await rename(paths.partial, paths.final);
        await rm(paths.sidecar, { force: true });
      });
    }
    const resumedFrom = typeof kept === 'number' && kept > 0 ? kept : null;
    return { path: paths.final, bytes, sha256, resumedFrom, verified };
  } finally {
    await unlock();
  }
}
