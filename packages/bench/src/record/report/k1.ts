import type { BenchRecord } from '@memfit/contracts';
import { budget } from './columns.ts';
import { table } from './shared.ts';
import {
  checkGroups,
  checkPeak,
  checkRow,
  describeGroup,
  type ThresholdCheck,
} from './thresholds.ts';

const atLeast = (
  workload: ThresholdCheck['workload'],
  statistic: ThresholdCheck['statistic'],
  value: number,
): ThresholdCheck => ({ workload, statistic, comparison: '>=', value });

/** The K1 performance thresholds, in the order of the table. */
const K1 = {
  decode8: atLeast('decode-8k', 'median', 15),
  minimum8: atLeast('decode-8k', 'min', 13.5),
  decode32: atLeast('decode-32k', 'median', 10),
  prefill: atLeast('prefill-cold-12k', 'median', 100),
};
const K1_CAP_GIB = 8;

export function k1Table(valid: readonly BenchRecord[]) {
  return checkGroups(valid).map((group) => {
    const { problem: _problem, ...peak } = checkPeak(group, K1_CAP_GIB);
    const checks = {
      decode8: checkRow(group, K1.decode8),
      minimum8: checkRow(group, K1.minimum8),
      decode32: checkRow(group, K1.decode32),
      prefill: checkRow(group, K1.prefill),
      peak,
    };
    return {
      ...describeGroup(group),
      checks,
      pass: Object.values(checks).every((c) => c?.pass),
    };
  });
}

const PREFILL_4K = atLeast('prefill-cold-4k', 'median', 30);

/** The 4K prefill of each K1 configuration: it picks a K1 outcome and is no part of the verdict. */
export function k1Prefill4k(valid: readonly BenchRecord[]) {
  return checkGroups(valid).map((group) => ({
    ...describeGroup(group),
    result: checkRow(group, PREFILL_4K),
  }));
}

export function k1Markdown(
  k1: ReturnType<typeof k1Table>,
  prefill4k: ReturnType<typeof k1Prefill4k>,
): string[] {
  const text = prefill4k.map(({ result: r, ...c }) => {
    const verdict = r ? `${r.value} ${r.pass ? 'PASS' : 'FAIL'} (${r.id})` : 'not measured';
    return `${c.recipe} ${c.version}, ${c.model}, ${c.host}, ${budget(c.capBytes)}: ${verdict}`;
  });
  return [
    '## K1 performance checks',
    table(
      [
        'Recipe',
        'Version',
        'Model',
        'Mac',
        'Cap',
        '8K median ≥15',
        '8K min ≥13.5',
        '32K ≥10',
        'Cold 12K ≥100',
        'CP6 GiB ≤8',
        'Result',
      ],
      k1.map((r) => [
        r.recipe,
        r.version,
        r.model,
        r.host,
        budget(r.capBytes),
        ...Object.values(r.checks).map((c) =>
          c ? c.value + ' ' + (c.pass ? 'PASS' : 'FAIL') + ' (' + c.id + ')' : 'missing',
        ),
        r.pass ? 'PASS' : 'FAIL',
      ]),
    ),
    'prefill-cold-4k median ≥30 tok/s, not part of the result above; a FAIL while decode holds is ' +
      'the K1 outcome "Prefill is the open problem": ' +
      (text.join('; ') || 'not measured'),
  ];
}
