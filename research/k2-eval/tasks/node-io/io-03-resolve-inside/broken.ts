// Near miss: the containment test is a bare prefix check, so a sibling such as /srv/app-data
// passes as if it were inside /srv/app.
import { posix } from 'node:path';

export function resolveInside(root: string, relative: string): string {
  if (posix.isAbsolute(relative)) throw new Error(`absolute path not allowed: ${relative}`);
  const resolved = posix.resolve(root, relative);
  if (!resolved.startsWith(root)) {
    throw new Error(`path resolves outside the root: ${relative}`);
  }
  return resolved;
}
