// Cache-state preparation of the model file (mvp-features F04, ADR 0002 tool table).
// Residency is measured and the eviction done with `vmtouch`; memfit never runs `purge` and
// never asks for root. Every tool call goes through the injected `run`.
import type { CacheState } from '@memfit/contracts';
import type { RunCommand } from '@memfit/footprint';
import type { CacheStateName } from '../../runner/types.ts';

/**
 * vmtouch skips files above its default maximum size (500 MB) and then reports 0/0 pages, so
 * every call raises the limit far above any model file.
 */
export const VMTOUCH_MAX_FILE = '1024G';
/** At most this resident share counts as cold. */
export const COLD_MAX_PCT = 1;
/** At least this resident share counts as fully resident (reference). */
export const REFERENCE_MIN_PCT = 99;

/**
 * Resident share in percent from `vmtouch` output (`Resident Pages: r/t …`), rounded to two
 * decimals. `null` when the line is missing or the file has no pages (skipped or empty).
 */
export function parseResidencyPct(text: string): number | null {
  const match = /Resident Pages:\s*(\d+)\/(\d+)/.exec(text);
  if (match === null) return null;
  const resident = Number(match[1]);
  const total = Number(match[2]);
  if (total === 0) return null;
  return Math.min(100, Math.round((resident / total) * 10_000) / 100);
}

/** What preparing a cache state did: the recorded state and reasons that make the run INVALID. */
export type PreparedCache = { readonly cache: CacheState; readonly reasons: readonly string[] };

async function residencyPct(
  run: RunCommand,
  vmtouch: string,
  model: string,
): Promise<number | null> {
  const result = await run(vmtouch, ['-m', VMTOUCH_MAX_FILE, model]);
  return result.status === 'ok' ? parseResidencyPct(result.stdout) : null;
}

const fmt = (pct: number | null): string => (pct === null ? 'unknown' : `${pct} %`);

export function missingResidencyTool(requested: 'cold' | 'reference'): string {
  const how =
    requested === 'cold'
      ? 'install vmtouch (brew install vmtouch) so the eviction can be done and verified'
      : 'install vmtouch (brew install vmtouch) so the file can be loaded and verified';
  return `cache: ${requested} requested, residency cannot be verified; ${how}`;
}

/**
 * Brings the model file into the requested page-cache state and verifies it.
 *
 * - `warm`, `uncached`: no preparation; residency is only measured (`null` without vmtouch).
 * - `cold`: `vmtouch -e`, then verified ≤ 1 % resident. Without vmtouch, or when the verify
 *   fails, the run is recorded as `warm` with a reason: a failed eviction is never `cold`.
 * - `reference`: `vmtouch -t`, then verified ≥ 99 % resident; otherwise `warm` with a reason.
 */
export async function prepareCacheState(
  requested: CacheStateName,
  modelPath: string,
  vmtouch: string | null,
  run: RunCommand,
): Promise<PreparedCache> {
  if (requested === 'warm' || requested === 'uncached') {
    const pct = vmtouch === null ? null : await residencyPct(run, vmtouch, modelPath);
    return { cache: { state: requested, residencyBeforePct: pct, method: 'none' }, reasons: [] };
  }

  if (vmtouch === null) {
    return {
      cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
      reasons: [missingResidencyTool(requested)],
    };
  }

  if (requested === 'cold') {
    const before = await residencyPct(run, vmtouch, modelPath);
    if (before !== null && before <= COLD_MAX_PCT) {
      return { cache: { state: 'cold', residencyBeforePct: before, method: 'none' }, reasons: [] };
    }
    const evicted = await run(vmtouch, ['-e', '-m', VMTOUCH_MAX_FILE, modelPath]);
    const after = await residencyPct(run, vmtouch, modelPath);
    const method = evicted.status === 'ok' ? 'vmtouch-e' : 'none';
    if (evicted.status === 'ok' && after !== null && after <= COLD_MAX_PCT) {
      return { cache: { state: 'cold', residencyBeforePct: after, method }, reasons: [] };
    }
    const why = evicted.status === 'ok' ? `${fmt(after)} still resident` : evicted.detail;
    return {
      cache: { state: 'warm', residencyBeforePct: after, method },
      reasons: [
        `cache: cold not reached (${why}); run \`sudo purge\` yourself, then rerun the benchmark`,
      ],
    };
  }

  const touched = await run(vmtouch, ['-t', '-m', VMTOUCH_MAX_FILE, modelPath]);
  const after = await residencyPct(run, vmtouch, modelPath);
  if (touched.status === 'ok' && after !== null && after >= REFERENCE_MIN_PCT) {
    return {
      cache: { state: 'reference', residencyBeforePct: after, method: 'none' },
      reasons: [],
    };
  }
  const why = touched.status === 'ok' ? `${fmt(after)} resident` : touched.detail;
  return {
    cache: { state: 'warm', residencyBeforePct: after, method: 'none' },
    reasons: [`cache: reference not reached (${why}); free memory and rerun the benchmark`],
  };
}
