import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FREE_SPACE_FLOOR_BYTES, FreeSpaceError, checkFreeSpace } from './index.ts';

const GIB = 2 ** 30;
const free = (bytes: number) => ({
  statfs: () => Promise.resolve({ bavail: bytes / 4096, bsize: 4096 }),
});

describe('checkFreeSpace', () => {
  it('keeps 10 GiB free', () => {
    expect(FREE_SPACE_FLOOR_BYTES).toBe(10 * GIB);
  });

  it('refuses a write that would go below the floor', async () => {
    const error: unknown = await checkFreeSpace(3 * GIB, '/models', free(12 * GIB)).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(FreeSpaceError);
    expect(error).toMatchObject({
      code: 'low-space',
      dir: '/models',
      freeBytes: 12 * GIB,
      neededBytes: 3 * GIB,
      floorBytes: 10 * GIB,
    });
    expect((error as Error).message).toContain(
      '12.00 GiB free, the download needs 3.00 GiB, and 10.00 GiB must stay free; ' +
        'free at least 1.00 GiB more',
    );
  });

  it('allows a write that leaves exactly the floor, and not a byte more', async () => {
    await expect(checkFreeSpace(2 * GIB, '/models', free(12 * GIB))).resolves.toBeUndefined();
    await expect(checkFreeSpace(2 * GIB + 1, '/models', free(12 * GIB))).rejects.toThrow(
      FreeSpaceError,
    );
  });

  it('checks only the floor when the size is unknown', async () => {
    await expect(checkFreeSpace(0, '/models', free(10 * GIB))).resolves.toBeUndefined();
    await expect(checkFreeSpace(0, '/models', free(10 * GIB - 4096))).rejects.toThrow(
      /no known size/,
    );
  });

  it('asks the nearest ancestor that exists', async () => {
    const asked: string[] = [];
    await checkFreeSpace(1, '/disk/a/b', {
      statfs: (path) => {
        asked.push(path);
        return path === '/disk'
          ? Promise.resolve({ bavail: 11 * GIB, bsize: 1 })
          : Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' }));
      },
    });
    expect(asked).toEqual(['/disk/a/b', '/disk/a', '/disk']);
  });

  it('passes on any other failure of the file system', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    await expect(
      checkFreeSpace(1, '/models', { statfs: () => Promise.reject(denied) }),
    ).rejects.toBe(denied);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects a size of %s', async (bytes) => {
    await expect(checkFreeSpace(bytes, '/models', free(99 * GIB))).rejects.toThrow(RangeError);
  });

  it('works with the real file system', async () => {
    const base = await mkdtemp(join(tmpdir(), 'memfit-guard-'));
    try {
      const error: unknown = await checkFreeSpace(0, join(base, 'not', 'yet')).then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error === null || error instanceof FreeSpaceError).toBe(true);
      // No disk has room for this.
      await expect(checkFreeSpace(2 ** 80, dirname(base))).rejects.toThrow(FreeSpaceError);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
