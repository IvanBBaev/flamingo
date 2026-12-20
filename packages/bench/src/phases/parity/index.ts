/**
 * Parity phase (P0-07, feature F05, data-contracts §3.4): temperature-0 comparison of the
 * running engine with its own fully resident reference run.
 *
 * Design:
 * - Prompts: three fixed prompts, `PARITY_MAX_TOKENS` tokens each, hashed into
 *   `PARITY_PROMPT_SHA256` (prompts.ts). A reference run sends them twice (6 requests), any
 *   other run once (3 requests). Tokens are the logprob tokens when every output on both
 *   sides has logprobs, otherwise the streamed content pieces (one per token).
 * - Reference store (store.ts): a run in the `reference` cache state compares two identical
 *   passes (the A/A check), reports `referenceRecordId: 'self'` (its own record id covers
 *   this report, so it cannot name itself), and saves the first pass once its record is
 *   sealed (`onSealed`), linked to that record id. The key is recipe id, model sha256, ctx and
 *   prompt hash; the default directory is `~/.memfit/parity/`, outside `results/rows/**`.
 *   Any other run loads the reference by key and reports its record id; no reference means
 *   `not-run` with a reason that says to run `--cache reference --parity` first.
 * - A reference is the engine's own fully resident run, so a run that asked for `reference`
 *   counts as one only if the cache phase established that state. If it did not (no
 *   `vmtouch`, the file did not become resident, the cache phase did not run), the parity
 *   phase is `not-run`: no request is sent and no stored reference is replaced.
 * - A/A bound: `aaBoundPct = 100 - top1AgreementPct` of the reference's two passes, i.e. the
 *   share of token positions on which two identical requests to the same engine state
 *   disagree. A run reports the bound of the reference it was compared with.
 * - Mode and pass: `bit-exact` when the engine version and recorded argv (path, batch sizes,
 *   every flag) equal the reference's and the reference's A/A passes were identical; `pass`
 *   then means tokens and logprobs are identical. Otherwise `tolerance`; `pass` means the
 *   run's disagreement `100 - top1AgreementPct` is at most `aaBoundPct +
 *   TOLERANCE_MARGIN_PCT`.
 * - KL direction and top-k handling: see `klTopK` in compare.ts.
 */
import { isDeepStrictEqual } from 'node:util';
import type { ParityReport } from '@memfit/contracts';
import { chatCompletion } from '../../client/index.ts';
import type { CacheStateName, PhaseContext } from '../../runner/types.ts';
import {
  compareOutputs,
  countParityTokens,
  bothHaveLogprobs,
  type ParityOutput,
} from './compare.ts';
import {
  PARITY_MAX_TOKENS,
  PARITY_PROMPT_SHA256,
  PARITY_PROMPTS,
  PARITY_TOP_LOGPROBS,
} from './prompts.ts';
import {
  defaultParityStoreDir,
  loadReference,
  saveReference,
  type ParityReferenceKey,
} from './store.ts';

export * from './compare.ts';
export * from './format.ts';
export * from './prompts.ts';
export * from './store.ts';

/** Context of the parity phase: the engine of this workload is still running. */
export type ParityContext = PhaseContext & {
  /** OpenAI base of the running engine, including the recipe's basePath. */
  readonly apiBase: string;
  readonly logprobs: boolean;
  readonly recipeId: string;
  /** Probed engine version, `unknown` if the probe found none. */
  readonly engineVersion: string;
  /** Recorded argv of the running engine (home shown as `~`, no port). */
  readonly argv: readonly string[];
  readonly modelSha256: string;
  readonly buildSha256?: string;
  /**
   * The cache state the cache phase established for this run; it differs from the requested
   * `cacheState` when that one could not be reached. Absent when the cache phase did not run.
   */
  readonly establishedCacheState?: CacheStateName;
};

/**
 * What the parity phase returns. `onSealed`, if present, is called by the runner with the id
 * of the sealed record right after the record is written (the reference run saves itself then).
 */
export type ParityOutcome =
  | {
      readonly status: 'done';
      readonly report: ParityReport;
      readonly onSealed?: (recordId: string) => Promise<void>;
    }
  | { readonly status: 'not-run'; readonly reason: string };

/**
 * Parity phase hook: compares the engine's output with its own reference run. Called after
 * the last repetition, before the engine stops, and only for runs with `--parity`.
 */
export type ParityPhase = (context: ParityContext) => Promise<ParityOutcome>;

/** Percentage points of disagreement a `tolerance` run may show above the A/A bound. */
export const TOLERANCE_MARGIN_PCT = 5;

/** `referenceRecordId` of the reference run's own report. */
export const SELF_REFERENCE = 'self';

export type ParityPhaseOptions = {
  /** Reference store directory; default `~/.memfit/parity/`, resolved at call time. */
  readonly storeDir?: string;
  readonly requestTimeoutMs?: number;
};

const DEFAULT_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

const NOT_COMPARABLE = 'parity: the engine returned no tokens in a comparable form';

/** Reason of a `--cache reference` run whose `reference` state was not established. */
export const REFERENCE_NOT_ESTABLISHED =
  'parity: the reference cache state was not established; no reference saved';

/** Builds the parity phase with an injectable store directory. */
export function createParityPhase(options: ParityPhaseOptions = {}): ParityPhase {
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  return async (context) => {
    const storeDir = options.storeDir ?? defaultParityStoreDir();
    const key: ParityReferenceKey = {
      recipeId: context.recipeId,
      modelSha256: context.modelSha256,
      ctx: context.flags.ctx,
      promptSha256: PARITY_PROMPT_SHA256,
    };
    try {
      if (context.cacheState === 'reference') {
        if (context.establishedCacheState !== 'reference') {
          return { status: 'not-run', reason: REFERENCE_NOT_ESTABLISHED };
        }
        return await runReference(context, key, storeDir, timeoutMs);
      }
      return await runAgainstReference(context, key, storeDir, timeoutMs);
    } catch (error) {
      if (context.signal?.aborted === true) throw error;
      const message = error instanceof Error ? error.message : String(error);
      return { status: 'not-run', reason: `parity: ${message}` };
    }
  };
}

/** The default phase: reference store under `~/.memfit/parity/`. */
export const parityPhase: ParityPhase = createParityPhase();

async function runReference(
  context: ParityContext,
  key: ParityReferenceKey,
  storeDir: string,
  timeoutMs: number,
): Promise<ParityOutcome> {
  const first = await requestAll(context, timeoutMs);
  const second = await requestAll(context, timeoutMs);
  if (!comparable(first, second)) return { status: 'not-run', reason: NOT_COMPARABLE };
  const aa = compareOutputs(first, second);
  const aaBoundPct = 100 - aa.top1AgreementPct;
  const mode = aa.identical ? 'bit-exact' : 'tolerance';
  const report: ParityReport = {
    mode,
    referenceRecordId: SELF_REFERENCE,
    agreementTokens: aa.agreementTokens,
    top1AgreementPct: aa.top1AgreementPct,
    ...optionalMetrics(aa),
    aaBoundPct,
    pass: mode === 'bit-exact' ? aa.identical : passesTolerance(aa.top1AgreementPct, aaBoundPct),
  };
  return {
    status: 'done',
    report,
    onSealed: async (recordId) => {
      await saveReference(storeDir, {
        schema: 'memfit.parity-reference/0',
        key,
        recordId,
        ...(context.buildSha256 ? { buildSha256: context.buildSha256 } : {}),
        workload: context.workload,
        engineVersion: context.engineVersion,
        argv: [...context.argv],
        deterministic: aa.identical,
        aaBoundPct,
        outputs: first.map((output) => ({
          pieces: [...output.pieces],
          logprobs: output.logprobs === null ? null : output.logprobs.map(copyLogprob),
        })),
      });
    },
  };
}

async function runAgainstReference(
  context: ParityContext,
  key: ParityReferenceKey,
  storeDir: string,
  timeoutMs: number,
): Promise<ParityOutcome> {
  const reference = await loadReference(storeDir, key);
  if (reference === null) {
    return {
      status: 'not-run',
      reason:
        `parity: no reference for ${key.recipeId}, model ${key.modelSha256.slice(0, 12)}, ` +
        `ctx ${key.ctx}; run \`memfit bench --cache reference --parity\` first`,
    };
  }
  if (reference.buildSha256 !== context.buildSha256) {
    return { status: 'not-run', reason: 'parity: incompatible reference build or settings' };
  }
  const outputs = await requestAll(context, timeoutMs);
  if (!comparable(reference.outputs, outputs)) {
    return { status: 'not-run', reason: NOT_COMPARABLE };
  }
  const comparison = compareOutputs(reference.outputs, outputs);
  const samePath =
    reference.deterministic &&
    reference.engineVersion === context.engineVersion &&
    isDeepStrictEqual(reference.argv, [...context.argv]);
  const mode = samePath ? 'bit-exact' : 'tolerance';
  return {
    status: 'done',
    report: {
      mode,
      referenceRecordId: reference.recordId,
      agreementTokens: comparison.agreementTokens,
      top1AgreementPct: comparison.top1AgreementPct,
      ...optionalMetrics(comparison),
      aaBoundPct: reference.aaBoundPct,
      pass:
        mode === 'bit-exact'
          ? comparison.identical
          : passesTolerance(comparison.top1AgreementPct, reference.aaBoundPct),
    },
  };
}

/** `tolerance` pass rule: disagreement within the A/A bound plus the margin. */
export function passesTolerance(top1AgreementPct: number, aaBoundPct: number): boolean {
  return 100 - top1AgreementPct <= aaBoundPct + TOLERANCE_MARGIN_PCT;
}

/** KL and PPL delta only when computed; absent (not 0) otherwise. */
function optionalMetrics(comparison: { readonly klMean?: number; readonly pplDeltaPct?: number }): {
  klMean?: number;
  pplDeltaPct?: number;
} {
  return {
    ...(comparison.klMean === undefined ? {} : { klMean: comparison.klMean }),
    ...(comparison.pplDeltaPct === undefined ? {} : { pplDeltaPct: comparison.pplDeltaPct }),
  };
}

/** Both sides produced at least one token in the form the comparison will use. */
function comparable(reference: readonly ParityOutput[], run: readonly ParityOutput[]): boolean {
  const useLogprobs = bothHaveLogprobs(reference, run);
  return countParityTokens(reference, useLogprobs) > 0 && countParityTokens(run, useLogprobs) > 0;
}

/** Sends every parity prompt once, in order, at temperature 0 (the client's default). */
async function requestAll(context: ParityContext, timeoutMs: number): Promise<ParityOutput[]> {
  const outputs: ParityOutput[] = [];
  for (const prompt of PARITY_PROMPTS) {
    context.signal?.throwIfAborted();
    const result = await chatCompletion(
      context.apiBase,
      {
        prompt,
        maxTokens: PARITY_MAX_TOKENS,
        stream: true,
        ...(context.logprobs ? { topLogprobs: PARITY_TOP_LOGPROBS } : {}),
      },
      {
        timeoutMs,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      },
    );
    if (
      result.completionTokens !== PARITY_MAX_TOKENS ||
      (context.logprobs && result.logprobs?.length !== PARITY_MAX_TOKENS)
    ) {
      throw new Error('incomplete parity response');
    }
    outputs.push({
      pieces: [...(result.pieces ?? [])],
      logprobs: result.logprobs === null ? null : result.logprobs.map(copyLogprob),
    });
  }
  return outputs;
}

function copyLogprob(entry: {
  readonly token: string;
  readonly logprob: number;
  readonly top: readonly { readonly token: string; readonly logprob: number }[];
}): { token: string; logprob: number; top: { token: string; logprob: number }[] } {
  return {
    token: entry.token,
    logprob: entry.logprob,
    top: entry.top.map((alt) => ({ token: alt.token, logprob: alt.logprob })),
  };
}
