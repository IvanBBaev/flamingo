// ADR 0001: memfit ships no engine code. Fails if any native source or build file is in the
// working tree (outside node_modules, .git and build output).
import { fileURLToPath } from 'node:url';
import { findNativeFiles } from './lib/native.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const found = findNativeFiles(repoRoot);
for (const file of found)
  console.error(`check-native: native file not allowed (ADR 0001): ${file}`);
console.log(`check-native: ${found.length === 0 ? 'ok' : 'FAILED'}`);
process.exitCode = found.length === 0 ? 0 : 1;
