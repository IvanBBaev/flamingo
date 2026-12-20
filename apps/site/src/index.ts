import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export type SiteOptions = {
  readonly repoRoot: string;
  readonly outDir: string;
};

/** Keep the site self-contained for both GitHub project pages and local previews. */
export async function buildSite(options: SiteOptions): Promise<{ readonly pages: number }> {
  await mkdir(options.outDir, { recursive: true });
  await copyFile(new URL('./index.html', import.meta.url), join(options.outDir, 'index.html'));
  return { pages: 1 };
}
