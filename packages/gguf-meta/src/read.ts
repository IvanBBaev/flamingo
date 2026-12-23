import { open, type FileHandle } from 'node:fs/promises';
import type { GgufSummary } from '@memfit/contracts';
import { GgufError } from './errors.ts';
import { DEFAULT_LIMITS, type GgufLimits } from './limits.ts';
import { MoreBytesNeeded, parseGgufHead, type GgufHead } from './parse.ts';
import { summarize } from './summary.ts';

/** First read of a file; the head of a real model with its vocabulary is a few megabytes. */
const FIRST_READ_BYTES = 4 * 1024 * 1024;
/** Growth of the next read when the head did not fit. */
const GROWTH = 4;

export type ReadOptions = {
  readonly limits?: Partial<GgufLimits>;
};

function ioError(path: string, error: unknown): GgufError {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  const why = code ?? (error instanceof Error ? error.message : String(error));
  return new GgufError('io', `cannot read ${path} (${why})`, { cause: error });
}

async function readFully(file: FileHandle, target: Uint8Array, from: number): Promise<void> {
  let position = from;
  while (position < target.byteLength) {
    const { bytesRead } = await file.read(target, position, target.byteLength - position, position);
    if (bytesRead === 0) {
      throw new GgufError('truncated', `the file ended at byte ${position} while it was read`);
    }
    position += bytesRead;
  }
}

/**
 * Reads the head of the GGUF file at `path` (never its tensor data) and returns it with the
 * file size. Every failure is a `GgufError`.
 */
export async function readGgufHead(
  path: string,
  options: ReadOptions = {},
): Promise<{ head: GgufHead; fileBytes: number }> {
  const limits: GgufLimits = { ...DEFAULT_LIMITS, ...options.limits };
  let file: FileHandle;
  try {
    file = await open(path, 'r');
  } catch (error) {
    throw ioError(path, error);
  }
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw new GgufError('io', `cannot read ${path} (not a file)`);
    const fileBytes = stats.size;
    const cap = Math.min(fileBytes, limits.maxHeadBytes);
    let bytes = new Uint8Array(0);
    let want = Math.min(cap, FIRST_READ_BYTES);
    for (;;) {
      const next = new Uint8Array(want);
      next.set(bytes);
      await readFully(file, next, bytes.byteLength);
      bytes = next;
      try {
        return { head: parseGgufHead(bytes, fileBytes, limits), fileBytes };
      } catch (error) {
        if (!(error instanceof MoreBytesNeeded)) throw error;
        if (bytes.byteLength >= cap) {
          throw new GgufError(
            'limit',
            `the head of ${path} is larger than ${limits.maxHeadBytes} bytes`,
          );
        }
        want = Math.min(cap, Math.max(error.bytes, bytes.byteLength * GROWTH));
      }
    }
  } catch (error) {
    throw error instanceof GgufError ? error : ioError(path, error);
  } finally {
    await file.close().catch(() => undefined);
  }
}

/**
 * Reads the header, the metadata and the tensor index of a GGUF file without loading
 * weights, and returns its summary. Every failure is a `GgufError`.
 */
export async function readGgufSummary(
  path: string,
  options: ReadOptions = {},
): Promise<GgufSummary> {
  const { head, fileBytes } = await readGgufHead(path, options);
  return summarize(head, fileBytes);
}
