import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Skeleton (P0-01). W1-11 generates the real page from results/.

export type SiteOptions = {
  readonly repoRoot: string;
  readonly outDir: string;
};

/** Pure render of the placeholder page until W1-11 lands. */
export function renderPlaceholder(): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>memfit results</title></head>',
    '<body><h1>memfit results</h1><p>No published rows yet.</p></body>',
    '</html>',
    '',
  ].join('\n');
}

/** Writes the static site into `outDir`. */
export async function buildSite(options: SiteOptions): Promise<{ readonly pages: number }> {
  await mkdir(options.outDir, { recursive: true });
  await writeFile(join(options.outDir, 'index.html'), renderPlaceholder());
  return { pages: 1 };
}
