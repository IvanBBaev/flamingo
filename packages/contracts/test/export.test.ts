import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FROZEN_CONTRACTS, exportJsonSchemas } from '../scripts/json-schema.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function exported(): Promise<{ dir: string; files: string[] }> {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-schema-'));
  dirs.push(dir);
  return { dir, files: await exportJsonSchemas(dir) };
}

describe('JSON Schema export', () => {
  it('writes one schema per frozen contract and none for the others', async () => {
    const { dir, files } = await exported();
    expect(files).toEqual([
      'catalogue-entry.json',
      'catalogue.json',
      'gateway-config.json',
      'gguf-summary.json',
      'memory-breakdown.json',
      'net-call.json',
    ]);
    expect((await readdir(dir)).sort()).toEqual(files);
    expect(Object.keys(FROZEN_CONTRACTS)).toHaveLength(files.length);
  });

  it('writes strict object schemas that name their fields', async () => {
    const { dir, files } = await exported();
    for (const file of files) {
      const schema = JSON.parse(await readFile(join(dir, file), 'utf8')) as Record<string, unknown>;
      expect(schema['title'], file).toBe(file.replace('.json', ''));
      expect(schema['$schema'], file).toMatch(/^https:\/\/json-schema\.org\//);
      expect(schema['type'], file).toBe('object');
      expect(schema['additionalProperties'], file).toBe(false);
      expect(Object.keys(schema['properties'] as object).length, file).toBeGreaterThan(1);
    }
    const netCall = JSON.parse(await readFile(join(dir, 'net-call.json'), 'utf8')) as {
      properties: { schema: { const: string } };
      required: string[];
    };
    expect(netCall.properties.schema.const).toBe('memfit.net-call/1');
    expect(netCall.required).toContain('outcome');
  });

  it('removes the schema of a contract that is not frozen and keeps other files', async () => {
    const { dir, files } = await exported();
    await writeFile(join(dir, 'bench-record.json'), '{}\n');
    await writeFile(join(dir, 'README.md'), 'generated\n');
    await exportJsonSchemas(dir);
    expect((await readdir(dir)).sort()).toEqual([...files, 'README.md'].sort());
  });
});
