import type { ParityReport } from '@memfit/contracts';
import type { StoredReference } from './store.ts';
import { table } from '../../record/report/shared.ts';

/**
 * One line for a parity report. Without logprobs KL and PPL delta print as `n/a`, never as 0.
 * Example: `parity bit-exact pass | agreement 64 tok | top-1 100.0 % | KL: n/a |
 * PPL delta: n/a | A/A 0.0 % | reference self`.
 */
export function formatParity(report: ParityReport): string {
  const kl = report.klMean === undefined ? 'n/a' : report.klMean.toFixed(6);
  const ppl =
    report.pplDeltaPct === undefined
      ? 'n/a'
      : `${report.pplDeltaPct >= 0 ? '+' : ''}${report.pplDeltaPct.toFixed(2)} %`;
  return [
    `parity ${report.mode} ${report.pass ? 'pass' : 'FAIL'}`,
    `agreement ${report.agreementTokens} tok`,
    `top-1 ${report.top1AgreementPct.toFixed(1)} %`,
    `KL: ${kl}`,
    `PPL delta: ${ppl}`,
    `A/A ${report.aaBoundPct.toFixed(1)} %`,
    `reference ${report.referenceRecordId.slice(0, 12)}`,
  ].join(' | ');
}

/** The stored references as a Markdown table; the id is what `--parity-forget` takes. */
export function formatReferences(stored: readonly StoredReference[]): string {
  if (stored.length === 0) return 'No stored parity references.\n';
  const rows = stored.map(({ id, reference: r }) =>
    r === null
      ? [id.slice(0, 12), 'unreadable', ...Array<string>(8).fill('?')]
      : [
          id.slice(0, 12),
          r.key.recipeId,
          r.engineVersion,
          r.key.modelSha256.slice(0, 12),
          r.key.ctx,
          r.workload,
          r.key.promptSha256.slice(0, 12),
          r.recordId.slice(0, 12),
          r.deterministic ? 'yes' : 'no',
          r.aaBoundPct,
        ],
  );
  const headers = ['ID', 'Recipe', 'Version', 'Model', 'Context', 'Workload', 'Prompts', 'Record'];
  return table([...headers, 'Deterministic', 'A/A %'], rows) + '\n';
}
