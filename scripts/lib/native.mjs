// ADR 0001: memfit ships no engine code. Finds native source and build files in a tree
// (outside node_modules, .git and build output).
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP = new Set(['node_modules', '.git', 'dist', 'coverage']);
const BANNED_EXT = /\.(c|cc|cpp|cxx|h|hh|hpp|m|mm|metal|rs|cu|swift)$/i;
const BANNED_NAME = new Set(['binding.gyp', 'CMakeLists.txt', 'Cargo.toml']);

/**
 * @param {string} root directory to scan
 * @returns {string[]} banned files, relative to `root`, sorted
 */
export function findNativeFiles(root) {
  /** @type {string[]} */
  const found = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(join(dir, entry.name));
      } else if (BANNED_EXT.test(entry.name) || BANNED_NAME.has(entry.name)) {
        found.push(relative(root, join(dir, entry.name)));
      }
    }
  };
  walk(root);
  return found.sort();
}
