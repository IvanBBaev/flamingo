// ADR 0007 §6: runtime dependencies and direct dev dependencies must be MIT / Apache-2.0 /
// BSD / ISC. Transitive dev-only dependencies (never bundled) may also use the other
// permissive or file-level licences below.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const STRICT = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);
const DEV_TRANSITIVE = new Set([
  ...STRICT,
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'CC-BY-4.0',
  'Python-2.0',
  'MPL-2.0',
]);

/** @param {string[]} extra @returns {Record<string, { name: string, versions: string[] }[]>} */
function licences(extra) {
  const out = execFileSync('pnpm', ['licenses', 'list', '--json', ...extra], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function manifests() {
  const found = [join(repoRoot, 'package.json')];
  for (const group of ['apps', 'packages', 'research']) {
    for (const entry of readdirSync(join(repoRoot, group), { withFileTypes: true })) {
      if (entry.isDirectory()) found.push(join(repoRoot, group, entry.name, 'package.json'));
    }
  }
  return found.map((path) => JSON.parse(readFileSync(path, 'utf8')));
}

const directDev = new Set(
  manifests().flatMap((manifest) =>
    Object.keys(manifest.devDependencies ?? {}).filter((name) => !name.startsWith('@memfit/')),
  ),
);

const errors = [];
for (const [licence, packages] of Object.entries(licences(['--prod']))) {
  if (STRICT.has(licence)) continue;
  for (const pkg of packages)
    errors.push(`runtime ${pkg.name}@${pkg.versions.join(',')}: ${licence}`);
}
let count = 0;
for (const [licence, packages] of Object.entries(licences([]))) {
  for (const pkg of packages) {
    count += 1;
    const allowed = directDev.has(pkg.name) ? STRICT : DEV_TRANSITIVE;
    if (!allowed.has(licence)) errors.push(`dev ${pkg.name}@${pkg.versions.join(',')}: ${licence}`);
  }
}
for (const error of errors) console.error(`check-licences: not allowed (ADR 0007): ${error}`);
console.log(`check-licences: ${errors.length === 0 ? 'ok' : 'FAILED'} (${count} packages)`);
process.exitCode = errors.length === 0 ? 0 : 1;
