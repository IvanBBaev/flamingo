import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { buildSite } from '../src/index.ts';

it('builds a self-contained landing page with working section links and local commands', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'memfit-site-'));
  try {
    const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
    const outDir = join(temp, 'flamingo');
    expect(await buildSite({ repoRoot, outDir })).toEqual({ pages: 1 });
    const html = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(html).toContain('<title>Flamingo');
    expect(html).toContain('href="#quickstart"');
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toMatch(/(?:src|href)="\//);
    expect(html).toContain('node dist/memfit.mjs bench --help');
    expect(html).toContain('--out results/local');
    expect(html).toContain('GPL-3.0-only');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
