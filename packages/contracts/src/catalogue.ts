import { z } from 'zod';

/** v1: frozen by W0-01a (data-contracts §1, §3.10). */
export const CATALOGUE_CONTRACT_VERSION = 1;

export const CATALOGUE_SCHEMA_ID = 'memfit.catalogue/1';

/** Base-model licences the default catalogue may carry (ADR 0007 §5). */
export const catalogueLicenceSchema = z.enum(['Apache-2.0', 'MIT']);
export type CatalogueLicence = z.infer<typeof catalogueLicenceSchema>;

/**
 * One model file memfit can pull and verify (feature F14): where it is published, pinned to
 * a revision, and what the downloaded file must be. Unknown fields are rejected.
 */
export const catalogueEntrySchema = z.strictObject({
  /** The id `--model <id>` takes. */
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]*$/, 'lower-case letters, digits, dots, dashes and underscores'),
  /** Name shown to the user. */
  name: z.string().min(1),
  source: z.strictObject({
    kind: z.literal('huggingface'),
    /** `<owner>/<name>` of the repository. */
    repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/, '<owner>/<name>'),
    /** Commit of the repository: 40 hex digits, never a branch or a tag. */
    revision: z.string().regex(/^[0-9a-f]{40}$/, 'full lower-case commit hash'),
    /** Path of the file inside the repository; no `.` or `..` segment, no leading slash. */
    file: z
      .string()
      .regex(/^(?:(?!\.\.?\/)[\w.-]+\/)*[\w.-]+\.gguf$/, 'relative path of a .gguf file'),
  }),
  /** sha256 of the file. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'lower-case hex sha256'),
  sizeBytes: z.int().positive(),
  /** Quantisation of the file, e.g. `Q4_K_M`. */
  quantisation: z.string().min(1),
  /** SPDX identifier of the base model's licence. */
  licence: catalogueLicenceSchema,
  /** Where the publisher states the licence. */
  licenceUrl: z.url({ protocol: /^https$/ }),
});
export type CatalogueEntry = z.infer<typeof catalogueEntrySchema>;

/** `catalogue/models.json`: the curated models, each id once. */
export const catalogueSchema = z
  .strictObject({
    schema: z.literal(CATALOGUE_SCHEMA_ID),
    models: z.array(catalogueEntrySchema),
  })
  .refine(({ models }) => new Set(models.map((model) => model.id)).size === models.length, {
    message: 'model ids must be unique',
    path: ['models'],
  });
export type Catalogue = z.infer<typeof catalogueSchema>;
