import type { BenchFailure } from '@memfit/contracts';
import { describeExit } from '../../runner/death.ts';
import { budget, gib, NOT_RECORDED } from './columns.ts';
import { short, table } from './shared.ts';

/** A failure document as a report row: a run whose engine ended before the workload was done. */
export function failureFields(f: BenchFailure) {
  const { configuration: c, enforcement } = f;
  return {
    id: short(f),
    recipe: f.engine.recipeId,
    version: f.engine.version,
    model: f.model.file,
    quant: f.model.quant,
    workload: c.workload,
    ctx: c.ctx,
    capBytes: enforcement.mode === 'enforced' ? enforcement.capBytes : null,
    /** The cap that was asked for; the engine can end before it is applied. */
    requestedCapGb: c.enforcedGb,
    phase: f.phase,
    exit: f.exit,
    /** The footprint of the last sample before the end; null without a sample. */
    lastFootprintBytes: f.memory.samples.at(-1)?.footprintBytes ?? null,
    reasons: f.reasons,
  };
}
export type FailureRow = ReturnType<typeof failureFields>;

/** The exit class, and what else is known of the exit. */
export const exitText = (exit: BenchFailure['exit']) => `${exit.class}: ${describeExit(exit)}`;

const capCell = (r: FailureRow) =>
  r.capBytes === null && r.requestedCapGb !== null
    ? `${r.requestedCapGb} GiB requested, not applied`
    : budget(r.capBytes);

export function didNotFitMarkdown(rows: readonly FailureRow[]): string[] {
  return [
    '## Did not fit',
    'The engine ended before the workload was done. The exit class says how it ended; only killed-by-jetsam names memory as the cause.',
    table(
      [
        'ID',
        'Recipe',
        'Version',
        'Model file',
        'Quant',
        'Workload',
        'Context',
        'Cap',
        'Phase',
        'Exit',
        'Last footprint (GiB)',
        'Reasons',
      ],
      rows.map((r) => [
        r.id,
        r.recipe,
        r.version,
        r.model,
        r.quant,
        r.workload,
        r.ctx,
        capCell(r),
        r.phase,
        exitText(r.exit),
        gib(r.lastFootprintBytes) ?? NOT_RECORDED,
        r.reasons.join('; '),
      ]),
    ),
  ];
}
