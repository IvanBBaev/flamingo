// Skeleton (P0-01). W1-09 replaces these stubs.
import { notImplemented } from '@memfit/contracts';

export type StoredModel = {
  readonly id: string;
  readonly path: string;
  readonly bytes: number;
};

/** Lists models in `~/.memfit/models/`. */
export function listModels(): Promise<readonly StoredModel[]> {
  return notImplemented('models.listModels');
}
