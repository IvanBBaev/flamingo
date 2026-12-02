import { z } from 'zod';

/** v0 marker: placeholder until W0-01 freezes this contract (data-contracts §2). */
export const CATALOGUE_CONTRACT_VERSION = 0;

/** Placeholder schema; W0-01 replaces it with the frozen shape. */
export const catalogueEntrySchema = z.looseObject({});
export type CatalogueEntry = z.infer<typeof catalogueEntrySchema>;
