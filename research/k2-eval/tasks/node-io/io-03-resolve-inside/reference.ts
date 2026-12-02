import { posix } from 'node:path';

export function resolveInside(root: string, relative: string): string {
  if (posix.isAbsolute(relative)) throw new Error(`absolute path not allowed: ${relative}`);
  const resolved = posix.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(`${root}/`)) {
    throw new Error(`path resolves outside the root: ${relative}`);
  }
  return resolved;
}
