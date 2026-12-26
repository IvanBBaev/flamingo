import {
  promptTarget,
  round3,
  type PromptSize,
  type WorkloadName,
  type WorkloadSpec,
} from './index.ts';

/**
 * The sizing pass (P0-32): finds, per sized workload, the prompt word count whose reported
 * `usage.prompt_tokens` lands just below the workload's target. Two calibration requests fit
 * a line (tokens per word and template tokens); each workload then gets one confirmation
 * request and corrections until the count is at most the target and at most 1 % below it.
 */

export const SIZING = {
  /**
   * Word counts of the two calibration requests. The first is the label alone: with corpus
   * text in both, their different shares of code and prose would show up as template tokens.
   */
  calibrationWords: [1, 1024],
  /** Confirmation and correction requests per workload. */
  maxRequests: 6,
  /** A confirmed count lies at most this far, in percent, below the target. */
  lowPct: 1,
  /**
   * Tokens kept below the target, so a measured request whose label tokenizes slightly
   * longer than the sizing request's still stays at or below the target.
   */
  labelSlackTokens: 8,
} as const;

export const PROMPT_SIZE_UNVERIFIED = 'prompt size unverified';

export function notConvergedReason(name: WorkloadName): string {
  return `prompt size not converged: ${name}`;
}

/**
 * The reported prompt tokens of one `max_tokens: 1` request of `words` words, `no-usage` when
 * the response carries no usable count, `failed` when the request was refused (for example a
 * prompt beyond the context).
 */
export type SizingCount = number | 'no-usage' | 'failed';
export type CountPrompt = (label: string, words: number) => Promise<SizingCount>;

/** Request labels; none of them is the first word of a measured request. */
export const CALIBRATION_LABELS = ['memfit-size-a', 'memfit-size-b'] as const;
export const sizingLabel = (name: WorkloadName): string => `${name}-size`;

type Point = { readonly words: number; readonly tokens: number };

function fallback(spec: WorkloadSpec, target: number, requests: number): PromptSize {
  return {
    nominalCtx: spec.nominalCtx as number,
    target,
    words: target,
    reason: PROMPT_SIZE_UNVERIFIED,
    requests,
  };
}

/** Sizes every sized workload of `specs`; unsized ones (`sustained`) are left out. */
export async function sizePrompts(
  specs: readonly WorkloadSpec[],
  count: CountPrompt,
): Promise<Map<WorkloadName, PromptSize>> {
  const sizes = new Map<WorkloadName, PromptSize>();
  const sized = specs.filter((spec) => promptTarget(spec) !== null);
  if (sized.length === 0) return sizes;

  const [w1, w2] = SIZING.calibrationWords;
  const c1 = await count(CALIBRATION_LABELS[0], w1);
  const c2 = typeof c1 === 'number' ? await count(CALIBRATION_LABELS[1], w2) : c1;
  if (typeof c1 !== 'number' || typeof c2 !== 'number' || c2 <= c1) {
    for (const spec of sized) sizes.set(spec.name, fallback(spec, promptTarget(spec) as number, 0));
    return sizes;
  }
  const slope = (c2 - c1) / (w2 - w1);
  const intercept = c1 - slope * w1;

  for (const spec of sized) {
    sizes.set(spec.name, await sizeOne(spec, slope, intercept, count));
  }
  return sizes;
}

async function sizeOne(
  spec: WorkloadSpec,
  slope: number,
  intercept: number,
  count: CountPrompt,
): Promise<PromptSize> {
  const target = promptTarget(spec) as number;
  const nominalCtx = spec.nominalCtx as number;
  const lo = Math.ceil((target * (100 - SIZING.lowPct)) / 100);
  const hi = target - SIZING.labelSlackTokens;
  const aim = Math.floor((lo + hi) / 2);

  let below: Point | undefined; // largest count at or below `hi`
  let above: number | undefined; // smallest word count that was too long or refused
  let last: Point | undefined;
  let previous: Point | undefined;
  let words = Math.max(1, Math.round((aim - intercept) / slope));
  let sent = 0;

  while (sent < SIZING.maxRequests) {
    sent += 1;
    const reported = await count(sizingLabel(spec.name), words);
    if (reported === 'no-usage') return fallback(spec, target, sent);
    if (reported === 'failed') {
      above = Math.min(above ?? words, words);
      words = below ? Math.floor((below.words + words) / 2) : Math.floor(words * 0.8);
    } else {
      const point = { words, tokens: reported };
      if (reported >= lo && reported <= hi) {
        const templateTokens = Math.max(0, intercept);
        return {
          nominalCtx,
          target,
          words,
          reason: null,
          requests: sent,
          tokensPerWord: round3((reported - templateTokens) / words),
          templateTokens: round3(templateTokens),
        };
      }
      if (reported <= hi) {
        if (!below || point.words > below.words) below = point;
      } else above = Math.min(above ?? words, words);
      previous = last;
      last = point;
      // Secant through the last two counts; the calibration slope before there are two.
      const secant =
        previous && previous.words !== last.words
          ? (last.tokens - previous.tokens) / (last.words - previous.words)
          : 0;
      const rate = secant > 0 ? secant : slope;
      words = last.words + Math.round((aim - last.tokens) / rate);
    }
    // Stay strictly inside the bracket of known short and known long word counts.
    const floor = below?.words ?? 0;
    if (above !== undefined && (words <= floor || words >= above)) {
      words = Math.floor((floor + above) / 2);
    } else if (words <= floor) words = floor + 1;
    if (words < 1) words = 1;
    if (above !== undefined && words <= floor) break; // no word count left between them
  }
  return {
    nominalCtx,
    target,
    words: below?.words ?? Math.max(1, Math.floor(aim / Math.max(slope, 1))),
    reason: notConvergedReason(spec.name),
    requests: sent,
  };
}
