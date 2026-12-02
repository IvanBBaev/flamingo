import { fileURLToPath } from 'node:url';
import { buildSite } from './index.ts';

const siteDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const { pages } = await buildSite({ repoRoot, outDir: `${siteDir}dist` });
console.log(`site: wrote ${pages} page(s) to apps/site/dist`);
