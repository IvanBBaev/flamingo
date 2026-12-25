import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  catalogueEntrySchema,
  catalogueSchema,
  gatewayConfigSchema,
  ggufSummarySchema,
  memoryBreakdownSchema,
  netCallSchema,
} from '../src/index.ts';

/**
 * File name without `.json` → schema, for every contract frozen at v1 (data-contracts §1).
 * A contract still at v0 is not listed and gets no JSON Schema.
 */
export const FROZEN_CONTRACTS = {
  catalogue: catalogueSchema,
  'catalogue-entry': catalogueEntrySchema,
  'gateway-config': gatewayConfigSchema,
  'gguf-summary': ggufSummarySchema,
  'memory-breakdown': memoryBreakdownSchema,
  'net-call': netCallSchema,
} as const;

/**
 * Writes `<name>.json` for every frozen contract into `outDir`, removes every other `.json`
 * file there and returns the sorted file names.
 */
export async function exportJsonSchemas(outDir: string): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const files = Object.keys(FROZEN_CONTRACTS)
    .map((name) => `${name}.json`)
    .sort();
  for (const file of await readdir(outDir)) {
    if (file.endsWith('.json') && !files.includes(file)) await rm(join(outDir, file));
  }
  for (const [name, schema] of Object.entries(FROZEN_CONTRACTS)) {
    const document = { title: name, ...z.toJSONSchema(schema) };
    await writeFile(join(outDir, `${name}.json`), `${JSON.stringify(document, null, 2)}\n`);
  }
  return files;
}
