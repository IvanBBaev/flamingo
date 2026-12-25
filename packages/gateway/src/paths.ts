import { randomBytes } from 'node:crypto';
import type { Stats } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { errnoOf, GatewayError } from './errors.ts';

export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

/** `sun_path` holds 104 bytes on macOS, the final NUL included. */
const MAX_SOCKET_PATH_BYTES = 103;

/** `<home>/.memfit/run`. */
export function defaultRunRoot(home: string = homedir()): string {
  return join(home, '.memfit', 'run');
}

/** Why `info` could be read or replaced by another user, or null when it could not. */
export function exposure(info: Stats): string | null {
  if (info.uid !== process.getuid?.()) return 'belongs to another user';
  if ((info.mode & 0o077) !== 0) {
    return `has mode ${(info.mode & 0o777).toString(8).padStart(4, '0')}, which lets other users in`;
  }
  return null;
}

/** Refuses a directory that is a symlink, belongs to someone else or is open to other users. */
export async function assertPrivateDir(path: string): Promise<void> {
  let info: Stats;
  try {
    info = await lstat(path);
  } catch (error) {
    throw new GatewayError('unsafe-path', `cannot inspect directory ${path}`, {
      cause: error,
    });
  }
  const problem = info.isDirectory() ? exposure(info) : 'is not a directory';
  if (problem !== null) throw new GatewayError('unsafe-path', `${path} ${problem}`);
}

export type RunDir = {
  readonly dir: string;
  /** Where the engine listens. */
  readonly socketPath: string;
  /** Deletes the directory and the socket in it. */
  remove(): Promise<void>;
};

/** Makes a new `0700` directory for one engine run (ADR 0004). */
export async function createRunDir(root: string = defaultRunRoot()): Promise<RunDir> {
  await mkdir(root, { recursive: true, mode: DIR_MODE });
  await assertPrivateDir(root);
  const dir = await mkdtemp(join(root, `${randomBytes(3).toString('hex')}-`));
  const socketPath = join(dir, 'engine.sock');
  try {
    assertSocketPath(socketPath);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    socketPath,
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

function assertSocketPath(path: string): void {
  if (!isAbsolute(path)) throw new GatewayError('unsafe-path', `${path} is not an absolute path`);
  if (Buffer.byteLength(path) > MAX_SOCKET_PATH_BYTES) {
    throw new GatewayError(
      'unsafe-path',
      `${path} is longer than the ${MAX_SOCKET_PATH_BYTES} bytes a UNIX socket path may have`,
    );
  }
}

/**
 * Checks where the engine listens. The `0700` directory is what keeps other users out; the
 * socket is narrowed to `0600` as well when the engine has already created it.
 */
export async function secureSocket(path: string): Promise<void> {
  assertSocketPath(path);
  await assertPrivateDir(dirname(path));
  let info: Stats;
  try {
    info = await lstat(path);
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return;
    throw new GatewayError('unsafe-path', `cannot inspect socket ${path}`, {
      cause: error,
    });
  }
  if (!info.isSocket()) throw new GatewayError('unsafe-path', `${path} is not a UNIX socket`);
  if (info.uid !== process.getuid?.()) {
    throw new GatewayError('unsafe-path', `${path} belongs to another user`);
  }
  await chmod(path, FILE_MODE);
}
