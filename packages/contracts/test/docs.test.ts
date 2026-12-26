import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contracts from '../src/index.ts';

const {
  BENCH_RECORD_ID_OMIT,
  HASH_EXCLUDED_FIELDS,
  ID_EXCLUDED_FIELDS,
  benchLatencySchema,
  benchPromptSchema,
  benchRecordSchema,
  benchResultsSchema,
  benchWorkloadNameSchema,
  cacheStateSchema,
  canonicalSha256,
  catalogueSchema,
  enforcementReportSchema,
  gatewayConfigSchema,
  ggufSummarySchema,
  hostReportSchema,
  memoryBreakdownSchema,
  memorySeriesSchema,
  netCallSchema,
  parityReportSchema,
  recipeSchema,
  requestEvidenceSchema,
  sealRecord,
  validityReportSchema,
} = contracts;

// The contracts document names every key the persisted v0 schemas accept (P0-33). A key is
// mentioned when a `ts` block of its section declares it, with `?` exactly when the schema
// makes it optional. A schema that has its own section is checked there, not where it is
// embedded.

type Schema = z.core.$ZodType;
type Key = { readonly path: string; readonly name: string; readonly optional: boolean };

const DOC = readFileSync(
  new URL('../../../docs/architecture/data-contracts.md', import.meta.url),
  'utf8',
);

/** Every key `root` accepts, nested objects, arrays, unions and records included. */
function keysOf(root: Schema, documentedElsewhere: readonly Schema[] = []): Key[] {
  const elsewhere = new Set(documentedElsewhere);
  const keys = new Map<string, Key>();
  const walk = (schema: Schema, path: string): void => {
    if (schema !== root && elsewhere.has(schema)) return;
    if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
      walk(schema.unwrap(), path);
    } else if (schema instanceof z.ZodArray) {
      walk(schema.element, path);
    } else if (schema instanceof z.ZodRecord) {
      walk(schema.valueType, path);
    } else if (schema instanceof z.ZodUnion) {
      for (const option of schema.options) walk(option, path);
    } else if (schema instanceof z.ZodObject) {
      for (const [name, member] of Object.entries(schema.shape as Record<string, Schema>)) {
        const at = path === '' ? name : `${path}.${name}`;
        const optional = member instanceof z.ZodOptional;
        keys.set(`${at}${optional ? '?' : ''}`, { path: at, name, optional });
        walk(member, at);
      }
    }
  };
  walk(root, '');
  return [...keys.values()];
}

/** The `ts` blocks under the `### <section>` heading of `doc`. */
function shapes(doc: string, section: string): string {
  const start = doc.indexOf(`\n### ${section} `);
  if (start < 0) throw new Error(`data-contracts.md has no section ${section}`);
  const rest = doc.slice(start + 1);
  const end = rest.search(/\n#{2,3} /);
  const body = end < 0 ? rest : rest.slice(0, end);
  return [...body.matchAll(/```ts\n([\s\S]*?)```/g)].map((block) => block[1] ?? '').join('\n');
}

/** The keys `text` does not declare, each as its path, with `?` when it is optional. */
function undeclared(keys: readonly Key[], text: string): string[] {
  return keys
    .filter(({ name, optional }) => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return !new RegExp(`(?<![\\w.])${escaped}${optional ? '\\?' : ''}:`).test(text);
    })
    .map(({ path, optional }) => (optional ? `${path}?` : path));
}

const EMBEDDED_IN_BENCH_RECORD = [
  hostReportSchema,
  cacheStateSchema,
  enforcementReportSchema,
  memorySeriesSchema,
  parityReportSchema,
  validityReportSchema,
];

/** The shapes of `workload.ts`, all in §3.12. Checked as one union: one of them has no key yet. */
const WORKLOAD_PARTS = [
  benchPromptSchema,
  benchResultsSchema,
  benchLatencySchema,
  requestEvidenceSchema,
] as const;

const CONTRACTS: readonly {
  name: string;
  section: string;
  schema: Schema;
  elsewhere?: readonly Schema[];
}[] = [
  { name: 'MemorySeries', section: '3.1', schema: memorySeriesSchema },
  { name: 'Recipe', section: '3.2', schema: recipeSchema },
  {
    name: 'BenchRecord',
    section: '3.3',
    schema: benchRecordSchema,
    elsewhere: [...EMBEDDED_IN_BENCH_RECORD, ...WORKLOAD_PARTS],
  },
  { name: 'ValidityReport', section: '3.4', schema: validityReportSchema },
  { name: 'CacheState', section: '3.4', schema: cacheStateSchema },
  { name: 'EnforcementReport', section: '3.4', schema: enforcementReportSchema },
  { name: 'ParityReport', section: '3.4', schema: parityReportSchema },
  { name: 'HostReport', section: '3.5', schema: hostReportSchema },
  { name: 'GgufSummary', section: '3.8', schema: ggufSummarySchema },
  { name: 'MemoryBreakdown', section: '3.8', schema: memoryBreakdownSchema },
  { name: 'NetCall', section: '3.9', schema: netCallSchema },
  { name: 'Catalogue', section: '3.10', schema: catalogueSchema },
  { name: 'GatewayConfig', section: '3.11', schema: gatewayConfigSchema },
  { name: 'the workload parts', section: '3.12', schema: z.union(WORKLOAD_PARTS) },
];

describe('data-contracts.md §3', () => {
  it.each(CONTRACTS)('§$section declares every key of $name', ({ section, schema, elsewhere }) => {
    const keys = keysOf(schema, elsewhere);
    expect(keys.length).toBeGreaterThan(0);
    expect(undeclared(keys, shapes(DOC, section))).toEqual([]);
  });

  it('§3.12 names every workload', () => {
    const text = shapes(DOC, '3.12');
    for (const name of benchWorkloadNameSchema.options) expect(text).toContain(`"${name}"`);
  });

  it('walks nested objects, arrays, unions and records', () => {
    const paths = (schema: Schema, elsewhere?: readonly Schema[]) =>
      keysOf(schema, elsewhere).map(({ path, optional }) => (optional ? `${path}?` : path));

    const record = paths(benchRecordSchema, EMBEDDED_IN_BENCH_RECORD);
    expect(record).toEqual(
      expect.arrayContaining([
        'executionId?',
        'configuration?',
        'configuration.promptTarget?',
        'engine.versionCheck?',
        'workload.prompt?',
        'workload.prompt.tokensMax',
        'latency.ttftMs.p95',
        'timing.sizingMs?',
        'timing.coldTrials?',
        'timing.coldTrials.loadMs',
        'memory',
        'validity',
      ]),
    );
    // Embedded contracts are checked in their own section.
    expect(record.some((path) => /^(?:host|memory|validity|parity|cache)\./.test(path))).toBe(
      false,
    );
    expect(record).not.toContain('timing.coldTrials.cache.state');

    expect(paths(memorySeriesSchema)).toEqual(
      expect.arrayContaining(['samples.tMs', 'quality?', 'quality.ballastVerified']),
    );
    expect(paths(enforcementReportSchema)).toEqual(
      expect.arrayContaining(['mode', 'capBytes', 'ballastBytes', 'wiredVerified', 'freeBytes']),
    );
    expect(paths(recipeSchema)).toEqual(expect.arrayContaining(['launch.env?', 'metrics?']));
    expect(paths(validityReportSchema)).toEqual(
      expect.arrayContaining([
        'preflight.settleMs',
        'inRun.thermalWorst',
        'aa?',
        'canary.deltaPct',
      ]),
    );
  });

  it('reports a key the document does not mention', () => {
    const synthetic = z.strictObject({
      hz: z.number(),
      samples: z.array(
        z.strictObject({ tMs: z.number(), notInTheDocument: z.number().nullable() }),
      ),
      alsoMissing: z.strictObject({ deeper: z.literal('x') }).optional(),
    });
    expect(undeclared(keysOf(synthetic), shapes(DOC, '3.1'))).toEqual([
      'samples.notInTheDocument',
      'alsoMissing?',
      'alsoMissing.deeper',
    ]);
  });

  it('reports a key whose optional marker differs from the document', () => {
    const synthetic = z.strictObject({
      hz: z.number().optional(),
      treeChanges: z.number(),
      source: z.string(),
    });
    expect(undeclared(keysOf(synthetic), shapes(DOC, '3.1'))).toEqual(['hz?', 'treeChanges']);
  });

  it('fails for a section the document does not have', () => {
    expect(() => shapes(DOC, '3.99')).toThrow('no section 3.99');
  });
});

describe('data-contracts.md §2', () => {
  // `| contracts | `file.ts` | persisted | version | owner | used by |`
  const rows = [...DOC.matchAll(/^\|[^|]+\| `([a-z-]+)\.ts` \|[^|]+\| (\S+) \| (\S+) \|/gm)].map(
    (row) => ({ file: row[1] ?? '', version: row[2] ?? '', owner: row[3] ?? '' }),
  );
  const marker = (file: string): unknown =>
    (contracts as Record<string, unknown>)[
      `${file.toUpperCase().replaceAll('-', '_')}_CONTRACT_VERSION`
    ];

  it('lists every contract file with the version its marker carries', () => {
    const markers = Object.keys(contracts).filter((key) => key.endsWith('_CONTRACT_VERSION'));
    expect(rows).toHaveLength(markers.length);
    for (const { file, version } of rows) expect(version, file).toBe(`v${String(marker(file))}`);
  });

  it('marks the frozen contracts as v1 with their story and every other contract as v0', () => {
    const frozen = rows.filter(({ version }) => version === 'v1');
    expect(Object.fromEntries(frozen.map(({ file, owner }) => [file, owner]))).toEqual({
      catalogue: 'W0-01a',
      gateway: 'W0-01c',
      gguf: 'W0-01a',
      net: 'W0-01a',
    });
    expect(rows.filter(({ version }) => version === 'v0')).toHaveLength(
      rows.length - frozen.length,
    );
  });
});

describe('data-contracts.md §4', () => {
  const section = DOC.slice(DOC.indexOf('\n## 4. '));
  const rule = (field: string): string => {
    const bullet = section.split('\n- ').find((item) => item.startsWith(`\`${field}\` =`));
    if (bullet === undefined) throw new Error(`§4 has no rule for ${field}`);
    return bullet.slice(0, bullet.indexOf('.'));
  };
  const named = (text: string): string[] =>
    [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '').slice(1);

  it('names every field the code leaves out of id and of hash, and no other', () => {
    expect(named(rule('id')).sort()).toEqual(
      [...ID_EXCLUDED_FIELDS, ...BENCH_RECORD_ID_OMIT].sort(),
    );
    expect(named(rule('hash'))).toEqual([...HASH_EXCLUDED_FIELDS]);
  });

  it('states the rule the code computes', () => {
    const row = {
      schema: 'memfit.bench-record/0',
      executionId: 'a',
      createdAt: '2026-12-24T00:00:00.000Z',
      results: { median: 1 },
    };
    const {
      id: _id,
      hash: _hash,
      createdAt: _createdAt,
      ...idInput
    } = { ...row, id: '', hash: '' };
    const sealed = sealRecord(row, { omit: BENCH_RECORD_ID_OMIT });
    const { hash: _sealedHash, ...hashInput } = sealed;

    expect(sealed.id).toBe(canonicalSha256(idInput));
    expect(sealed.hash).toBe(canonicalSha256(hashInput));

    const later = sealRecord(
      { ...row, createdAt: '2026-12-25T00:00:00.000Z' },
      { omit: BENCH_RECORD_ID_OMIT },
    );
    expect(later.id).toBe(sealed.id);
    expect(later.hash).not.toBe(sealed.hash);

    const repeat = sealRecord({ ...row, executionId: 'b' }, { omit: BENCH_RECORD_ID_OMIT });
    expect(repeat.id).not.toBe(sealed.id);
  });
});
