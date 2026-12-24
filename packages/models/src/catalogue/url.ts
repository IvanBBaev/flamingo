import type { CatalogueEntry } from '@memfit/contracts';

/** Where a model file is published: repository, pinned revision, path in the repository. */
export type ModelSource = CatalogueEntry['source'];

/** The site catalogue models are published on. */
export const MODEL_HOST = 'https://huggingface.co';

/** `<base>/<repo>/resolve/<revision>/<file>`, every path segment percent-encoded. */
export function modelUrl(source: ModelSource, base: string = MODEL_HOST): string {
  const path = `${source.repo}/resolve/${source.revision}/${source.file}`;
  return `${base.replace(/\/+$/, '')}/${path.split('/').map(encodeURIComponent).join('/')}`;
}
