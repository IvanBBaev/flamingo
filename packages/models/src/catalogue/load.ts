import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogueSchema, type Catalogue, type CatalogueEntry } from '@memfit/contracts';

/** Path of the catalogue inside the repository. */
export const CATALOGUE_FILE = 'catalogue/models.json';

/** Schema issues named in a load error; `checkAll` lists all of them. */
const MAX_ISSUES_SHOWN = 3;

export type CatalogueErrorCode = 'unreadable' | 'invalid';

/** The catalogue file cannot be read, is not JSON, or does not match the schema. */
export class CatalogueError extends Error {
  override readonly name = 'CatalogueError';
  readonly code: CatalogueErrorCode;

  constructor(code: CatalogueErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Reads a catalogue file as JSON, without validating it. */
export async function readCatalogueJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new CatalogueError('unreadable', `cannot be read (${(error as Error).message})`, {
      cause: error,
    });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CatalogueError('invalid', `not valid JSON (${(error as Error).message})`, {
      cause: error,
    });
  }
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((text, key) => {
    if (typeof key === 'number') return `${text}[${key}]`;
    return text === '' ? String(key) : `${text}.${String(key)}`;
  }, '');
}

export type CatalogueValidation =
  | { readonly ok: true; readonly catalogue: Catalogue }
  /** One line per schema issue: `models[1].sha256: …`. */
  | { readonly ok: false; readonly errors: readonly string[] };

export function validateCatalogue(value: unknown): CatalogueValidation {
  const result = catalogueSchema.safeParse(value);
  if (result.success) return { ok: true, catalogue: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) =>
      issue.path.length === 0 ? issue.message : `${formatPath(issue.path)}: ${issue.message}`,
    ),
  };
}

/** Loads and validates one catalogue file; a `CatalogueError` names the file and the problem. */
export async function loadCatalogueFile(path: string): Promise<readonly CatalogueEntry[]> {
  let value: unknown;
  try {
    value = await readCatalogueJson(path);
  } catch (error) {
    if (!(error instanceof CatalogueError)) throw error;
    throw new CatalogueError(error.code, `${path}: ${error.message}`, { cause: error });
  }
  const result = validateCatalogue(value);
  if (result.ok) return result.catalogue.models;
  const shown = result.errors.slice(0, MAX_ISSUES_SHOWN).join('; ');
  const more = result.errors.length - MAX_ISSUES_SHOWN;
  throw new CatalogueError('invalid', `${path}: ${shown}${more > 0 ? `; and ${more} more` : ''}`);
}

/** Loads `catalogue/models.json` of the repository at `repoRoot`. */
export function loadCatalogue(repoRoot: string): Promise<readonly CatalogueEntry[]> {
  return loadCatalogueFile(join(repoRoot, CATALOGUE_FILE));
}

/**
 * Candidate paths of the shipped catalogue, seen from the bundle (`dist/memfit.mjs`) and from
 * this source file. The bundle path comes first: four levels above `dist/` is outside the
 * installation.
 */
export function catalogueCandidates(moduleUrl: string = import.meta.url): string[] {
  return ['../', '../../../../'].map((up) =>
    fileURLToPath(new URL(up + CATALOGUE_FILE, moduleUrl)),
  );
}

/** Path of the shipped catalogue, or `undefined` when there is none. */
export function findCatalogue(): string | undefined {
  return catalogueCandidates().find((candidate) => existsSync(candidate));
}
