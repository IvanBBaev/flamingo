// Bundles apps/cli into dist/memfit.mjs, the single file the Homebrew formula ships (ADR 0005).
// MEMFIT_VERSION overrides the version baked into the bundle (release.yml sets it from the tag).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const cliPackage = JSON.parse(await readFile(`${repoRoot}apps/cli/package.json`, 'utf8'));
const version = process.env.MEMFIT_VERSION ?? cliPackage.version;
// The release tag filter is only `v*`; a tag that is not a version must not produce a bundle.
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`bundle: "${version}" is not a version (expected 1.2.3 or 1.2.3-rc.1)`);
  process.exit(1);
}

await build({
  entryPoints: [`${repoRoot}apps/cli/src/main.ts`],
  outfile: `${repoRoot}dist/memfit.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: '#!/usr/bin/env node' },
  define: { __MEMFIT_VERSION__: JSON.stringify(version) },
  legalComments: 'inline',
  logLevel: 'warning',
});
console.log(`bundle: dist/memfit.mjs (${version})`);
