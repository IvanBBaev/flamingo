import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, rm, unlink, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { errnoOf, GatewayError, messageOf } from './errors.ts';
import { assertPrivateDir, DIR_MODE, exposure, FILE_MODE } from './paths.ts';

const TOKEN_BYTES = 32;
/** 32 bytes in hex. Nothing in it needs quoting, in a header or in a `security` command. */
export const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

const SECURITY_BIN = '/usr/bin/security';
/** Long enough to answer the dialog that unlocks a Keychain. */
const SECURITY_TIMEOUT_MS = 60_000;
/** `errSecItemNotFound` as an exit code of `security`. */
const NOT_FOUND = 44;

const SERVICE = 'memfit-gateway';
const ACCOUNT = 'memfit';

export type SecurityResult = {
  readonly code: number | null;
  readonly stdout: string;
};
/** Runs the macOS `security` CLI. `code` is null when it did not start or was stopped. */
export type SecurityRunner = (args: readonly string[], stdin?: string) => Promise<SecurityResult>;

export const runSecurity: SecurityRunner = (args, stdin = '') =>
  new Promise((resolve) => {
    const child = execFile(
      SECURITY_BIN,
      [...args],
      { timeout: SECURITY_TIMEOUT_MS, encoding: 'utf8' },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
        resolve({ code, stdout });
      },
    );
    // A child that never started or has already exited; the callback above reports it.
    child.stdin?.on('error', () => {});
    child.stdin?.end(stdin);
  });

export type TokenStoreOptions = {
  /** Fallback file; `~/.memfit/gateway-token` by default. */
  readonly filePath?: string;
  readonly security?: SecurityRunner;
};

export type GatewayToken = {
  readonly token: string;
  readonly source: 'keychain' | 'file';
};

export function defaultTokenPath(home: string = homedir()): string {
  return join(home, '.memfit', 'gateway-token');
}

/**
 * Returns the gateway token and makes one on first use. It lives in the login Keychain, or
 * in a `0600` file when the Keychain cannot be used (ADR 0004). A file that exists always
 * wins: agents already hold its token, and a Keychain that works again must not change it.
 */
export async function loadOrCreateToken(options: TokenStoreOptions = {}): Promise<GatewayToken> {
  const filePath = options.filePath ?? defaultTokenPath();
  const security = options.security ?? runSecurity;

  const stored = await readTokenFile(filePath);
  if (stored !== null) return { token: stored, source: 'file' };

  let found = await findInKeychain(security);
  if (found.state === 'missing') {
    // `-i` reads the command from stdin: an argument would show the token in `ps`.
    await security(['-i'], `add-generic-password -a ${ACCOUNT} -s ${SERVICE} -w ${newToken()}\n`);
    // Read back what is stored: another process may have added its token first.
    found = await findInKeychain(security);
  }
  if (found.state === 'found') return { token: found.token, source: 'keychain' };
  return { token: await createTokenFile(filePath), source: 'file' };
}

export type FoundToken = {
  /** `unusable`: the Keychain could not be asked, so an item may still be in it. */
  readonly keychain: 'present' | 'missing' | 'unusable';
  readonly file: 'present' | 'missing';
  /** Where the file is, or would be. */
  readonly filePath: string;
};

/**
 * Says where a gateway token is stored, and changes nothing. It never reads the token, so it
 * does not say whether the token is usable; when both exist, the gateway takes the file.
 */
export async function findToken(options: TokenStoreOptions = {}): Promise<FoundToken> {
  const filePath = options.filePath ?? defaultTokenPath();
  const security = options.security ?? runSecurity;

  // Without `-w`, `security` prints the attributes of the item and not its secret.
  const { code } = await security(['find-generic-password', '-a', ACCOUNT, '-s', SERVICE]);
  const keychain = code === 0 ? 'present' : code === NOT_FOUND ? 'missing' : 'unusable';
  try {
    await lstat(filePath);
    return { keychain, file: 'present', filePath };
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return { keychain, file: 'missing', filePath };
    throw new GatewayError('token-store', `cannot inspect ${filePath}: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

export type RemovedToken = {
  /** `unusable`: the Keychain could not be asked, so an item may still be in it. */
  readonly keychain: 'removed' | 'missing' | 'unusable';
  readonly file: 'removed' | 'missing';
};

/** Deletes the token from the Keychain and from the file; the next start makes a new one. */
export async function removeToken(options: TokenStoreOptions = {}): Promise<RemovedToken> {
  const filePath = options.filePath ?? defaultTokenPath();
  const security = options.security ?? runSecurity;

  const { code } = await security(['delete-generic-password', '-a', ACCOUNT, '-s', SERVICE]);
  const keychain = code === 0 ? 'removed' : code === NOT_FOUND ? 'missing' : 'unusable';
  try {
    await unlink(filePath);
    return { keychain, file: 'removed' };
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return { keychain, file: 'missing' };
    throw new GatewayError('token-store', `cannot delete ${filePath}: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

type KeychainLookup =
  { readonly state: 'found'; readonly token: string } | { readonly state: 'missing' | 'unusable' };

async function findInKeychain(security: SecurityRunner): Promise<KeychainLookup> {
  const { code, stdout } = await security([
    'find-generic-password',
    '-a',
    ACCOUNT,
    '-s',
    SERVICE,
    '-w',
  ]);
  if (code === NOT_FOUND) return { state: 'missing' };
  if (code !== 0) return { state: 'unusable' };
  const token = stdout.trim();
  if (!TOKEN_PATTERN.test(token)) {
    throw new GatewayError(
      'token-invalid',
      `the Keychain item "${SERVICE}" does not hold a gateway token; delete it to get a new one`,
    );
  }
  return { state: 'found', token };
}

async function readTokenFile(path: string): Promise<string | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return null;
    throw new GatewayError('token-store', `cannot open ${path}: ${messageOf(error)}`, {
      cause: error,
    });
  }
  try {
    const info = await handle.stat();
    const problem = info.isFile() ? exposure(info) : 'is not a regular file';
    if (problem !== null) {
      throw new GatewayError(
        'unsafe-path',
        `${path} ${problem}; its token may be known to others, delete it to get a new one`,
      );
    }
    const token = (await handle.readFile('utf8')).trim();
    if (!TOKEN_PATTERN.test(token)) {
      throw new GatewayError(
        'token-invalid',
        `${path} does not hold a gateway token; delete it to get a new one`,
      );
    }
    return token;
  } finally {
    await handle.close();
  }
}

/** Creates the file complete or not at all, and returns the token that ended up in it. */
async function createTokenFile(path: string): Promise<string> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await assertPrivateDir(dir);
  const temporary = `${path}.${randomUUID()}`;
  try {
    const handle = await open(temporary, 'wx', FILE_MODE);
    try {
      await handle.writeFile(`${newToken()}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Unlike rename, link does not replace the token of a process that was faster.
    await link(temporary, path);
  } catch (error) {
    if (errnoOf(error) !== 'EEXIST') {
      throw new GatewayError('token-store', `cannot create ${path}: ${messageOf(error)}`, {
        cause: error,
      });
    }
  } finally {
    await rm(temporary, { force: true });
  }
  const token = await readTokenFile(path);
  if (token === null) throw new GatewayError('token-store', `${path} disappeared`);
  return token;
}
