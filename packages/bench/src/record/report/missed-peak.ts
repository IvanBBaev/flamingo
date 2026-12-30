import type { BenchRecord } from '@memfit/contracts';
import { gib } from './columns.ts';
import { short, table } from './shared.ts';

/** How the reason of the in-run footprint peak check starts (`inRunReasons`). */
const REASON = 'footprint peak missed between samples';

/** The rows the footprint peak check rejected, with the numbers to judge the verdict by. */
export function missedPeaks(rows: readonly BenchRecord[]) {
  return rows.flatMap((r) => {
    const { kernelPeakBytes, sampledPeakBytes, treeChanges, hz, quality } = r.memory;
    if (kernelPeakBytes === undefined || sampledPeakBytes === undefined) return [];
    if (!r.validity.reasons.some((reason) => reason.startsWith(REASON))) return [];
    return [
      {
        id: short(r),
        recipe: r.engine.recipeId,
        workload: r.workload.name,
        kernelPeakBytes,
        sampledPeakBytes,
        differenceBytes: kernelPeakBytes - sampledPeakBytes,
        treeChanges: treeChanges ?? null,
        hz,
        maxGapMs: quality?.maxGapMs ?? null,
      },
    ];
  });
}

export function missedPeaksMarkdown(rows: ReturnType<typeof missedPeaks>): string[] {
  return [
    '## Footprint peak missed between samples',
    'The kernel value adds the lifetime peak of each process. It is exact for one process and an upper bound for several, so for an engine of several processes the reason can be a false alarm.',
    table(
      [
        'ID',
        'Recipe',
        'Workload',
        'Kernel peak (GiB)',
        'Sampled peak (GiB)',
        'Difference (GiB)',
        'Tree changes',
        'Achieved Hz',
        'Longest gap (ms)',
      ],
      rows.map((r) => [
        r.id,
        r.recipe,
        r.workload,
        gib(r.kernelPeakBytes),
        gib(r.sampledPeakBytes),
        gib(r.differenceBytes),
        r.treeChanges ?? '?',
        r.hz,
        r.maxGapMs ?? '?',
      ]),
    ),
  ];
}
