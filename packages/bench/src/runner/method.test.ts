// Method `bench/4` (P0-70) on a FakeEngine run: the version, the comparison with an older
// record, and the evidence block of the report.
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalSha256, type BenchRecord } from '@memfit/contracts';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { assertComparable } from '../phases/validity/index.ts';
import { buildRecord } from '../record/index.ts';
import { compareRecords, makeReport, reportMarkdown } from '../record/report.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import { runBench } from './index.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

let out = '';
let record: BenchRecord;
beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-method-'));
  const run = await runBench(
    {
      flags: {
        recipe: FAKE_ENGINE_RECIPE,
        model: FAKE_ENGINE_RECIPE,
        ctx: 4096,
        reps: 1,
        parity: false,
        out,
        workloads: ['sustained'],
      },
      command: ['memfit', 'bench'],
    },
    matrixFakes(out),
  );
  record = run.records[0]!;
}, within(60_000));
afterAll(() => rm(out, { recursive: true, force: true }));

/** The same run as an older method would have named it: sealed anew, nothing else changed. */
function asMethod(method: string): BenchRecord {
  const { id: _id, hash: _hash, schema: _schema, configuration, ...rest } = record;
  const { id: _configurationId, ...fields } = configuration!;
  const older = { ...fields, method };
  return buildRecord({
    ...rest,
    executionId: '00000000-0000-4000-8000-000000000003',
    configuration: { ...older, id: canonicalSha256(older) },
  });
}

describe('method bench/4', () => {
  it('AC1: a record carries bench/4 and is not compared strictly with a bench/3 record', () => {
    expect(record.configuration?.method).toBe('bench/4');
    expect(() => assertComparable(record, asMethod('bench/4'), 'pair')).not.toThrow();
    expect(() => assertComparable(record, asMethod('bench/3'), 'pair')).toThrow(
      'pair: the records differ in method',
    );
    expect(compareRecords([asMethod('bench/4')], [record]).pass).toBe(true);
    const refused = compareRecords([asMethod('bench/3')], [record]);
    expect(refused.pass).toBe(false);
    expect(JSON.stringify(refused)).toContain('unpaired');
  });

  it('AC2: the report shows the evidence block of the run', () => {
    const report = makeReport([record]);
    expect(report.evidence).toHaveLength(1);
    expect(report.evidence[0]).toMatchObject({
      servedModel: record.engine.servedModel,
      requests: record.requests,
    });
    const text = reportMarkdown(report);
    expect(text).toContain(`### ${record.id.slice(0, 12)}: ${record.engine.recipeId}, sustained`);
    expect(text).toContain('| Cached prompt tokens |');
    expect(text).toContain(`| Served model | ${record.engine.servedModel} |`);
  });
});
