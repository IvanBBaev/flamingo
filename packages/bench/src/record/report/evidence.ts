import type { BenchRecord } from '@memfit/contracts';
import { gib, NOT_RECORDED } from './columns.ts';
import { short, table } from './shared.ts';

const difference = (a: number | undefined, b: number | undefined) =>
  a === undefined || b === undefined ? undefined : a - b;

/**
 * What a row stores beside its result, to judge the row by. Nothing here decides a verdict. A
 * value the record does not have is `undefined`, one that could not be read is `null`.
 */
export function evidence(r: BenchRecord) {
  const { memory, model, host, enforcement, requests } = r;
  // A series without samples stores a peak of 0 that nobody measured.
  const peak = memory.samples.length > 0 ? memory.peakCp6Bytes : undefined;
  let systemPurgeablePeakBytes: number | undefined;
  for (const { systemPurgeableBytes } of memory.samples) {
    if (systemPurgeableBytes !== undefined)
      systemPurgeablePeakBytes = Math.max(systemPurgeablePeakBytes ?? 0, systemPurgeableBytes);
  }
  const enforced = enforcement.mode === 'enforced' ? enforcement : undefined;
  return {
    id: short(r),
    recipe: r.engine.recipeId,
    workload: r.workload.name,
    estimate: model.estimate && {
      ...model.estimate,
      measuredPeakBytes: peak,
      measuredMinusEstimateBytes: difference(peak, model.estimate.totalBytes),
    },
    experts: model.experts,
    peaks:
      memory.kernelPeakBytes === undefined && memory.sampledPeakBytes === undefined
        ? undefined
        : {
            kernelPeakBytes: memory.kernelPeakBytes,
            sampledPeakBytes: memory.sampledPeakBytes,
            kernelMinusSampledBytes: difference(memory.kernelPeakBytes, memory.sampledPeakBytes),
          },
    paging: memory.paging,
    minFreeBytes: memory.minFreeBytes,
    treePurgeablePeakBytes: memory.treePurgeablePeakBytes,
    systemPurgeablePeakBytes,
    memoryNotes: memory.notes,
    requests,
    servedModel: r.engine.servedModel,
    host: {
      model: host.model,
      gpuWorkingSetBytes: host.gpuWorkingSetBytes,
      availableBytes: host.availableBytes,
      otherEngines: host.otherEngines,
      lowPowerMode: host.lowPowerMode,
      notes: host.notes,
    },
    ballast: {
      baselineBytes: enforced?.baselineBytes,
      starter: enforced?.starter,
      userWireLimitBytes: enforced?.userWireLimitBytes,
      notApplied: enforcement.mode === 'unenforced' ? enforcement.reason : undefined,
    },
  };
}
export type Evidence = ReturnType<typeof evidence>;

/** Shown for a value the record holds as `null`. */
const UNKNOWN = 'unknown';
type Value = string | undefined;

/** `text` of a stored value; `unknown` for `null` and nothing for a value that is not there. */
const show = <T>(value: T | null | undefined, text: (v: T) => string, missing = UNKNOWN): Value =>
  value === undefined ? undefined : value === null ? missing : text(value);

const size = (bytes: number) => `${gib(bytes)} GiB`;
const signed = (bytes: number) => (bytes > 0 ? '+' : '') + size(bytes);
const list = (values: readonly string[]) => (values.length > 0 ? values.join('; ') : 'none');
type Rate = NonNullable<NonNullable<Evidence['requests']>['engineDecode']>;
const rate = (r: Rate) =>
  `${r.medianTps.toFixed(1)} tok/s, largest difference ${r.maxDiffPct === null ? UNKNOWN : `${r.maxDiffPct.toFixed(1)} %`}`;

function lines(e: Evidence): [string, Value][] {
  const { estimate, peaks, requests, host, ballast } = e;
  return [
    [
      'Memory estimate',
      show(
        estimate,
        (x) =>
          `${size(x.totalBytes)} at ${x.ctx} tokens (weights ${size(x.weightsBytes)}, KV ${size(x.kvBytes)}, compute ${size(x.computeBytes)}; ${x.rule})`,
      ),
    ],
    ['Measured peak', estimate && (show(estimate.measuredPeakBytes, size) ?? NOT_RECORDED)],
    ['Measured minus estimate', show(estimate?.measuredMinusEstimateBytes, signed)],
    [
      'Experts',
      show(
        e.experts,
        (x) => `${x.count}, ${x.usedPerToken} per token, ${size(x.bytes)}`,
        'none, a dense model',
      ),
    ],
    ['Kernel footprint peak', show(peaks?.kernelPeakBytes, size)],
    ['Sampled footprint peak', show(peaks?.sampledPeakBytes, size)],
    ['Kernel minus sampled', show(peaks?.kernelMinusSampledBytes, signed)],
    [
      'Paging, whole Mac',
      show(
        e.paging,
        (p) =>
          `page-ins ${p.pageIns}, page-outs ${p.pageOuts}, swap-ins ${p.swapIns}, swap-outs ${p.swapOuts}`,
      ),
    ],
    ['Least free memory', show(e.minFreeBytes, size)],
    ['Purgeable peak, engine', show(e.treePurgeablePeakBytes, size)],
    ['Purgeable peak, whole Mac', show(e.systemPurgeablePeakBytes, size)],
    ['Memory notes', show(e.memoryNotes, list)],
    ['Served model', e.servedModel],
    [
      'Cached prompt tokens',
      show(
        requests?.cachedTokensMax,
        (n) => `at most ${n} per request`,
        'not reported by the engine, reuse not checked',
      ),
    ],
    ['Decode by the engine', show(requests?.engineDecode, rate, 'not reported by the engine')],
    ['Prefill by the engine', show(requests?.enginePrefill, rate, 'not reported by the engine')],
    [
      'Reasoning events per request',
      show(requests?.reasoningEvents, (x) => `${x.min} to ${x.max}`),
    ],
    [
      'First answer event',
      show(requests?.firstAnswerMedianMs, (ms) => `${ms.toFixed(0)} ms`, 'no answer reached'),
    ],
    ['Prompt corpus', show(requests?.corpusSha256, (sha) => sha.slice(0, 12))],
    ['Tokens per word', show(requests?.tokensPerWord, (n) => n.toFixed(3), 'not confirmed')],
    ['Template tokens', show(requests?.templateTokens, (n) => n.toFixed(1), 'not confirmed')],
    ['Mac model', show(host.model, String)],
    ['GPU working set', show(host.gpuWorkingSetBytes, size)],
    ['Available memory', show(host.availableBytes, size)],
    [
      'Other engines',
      show(host.otherEngines, (x) =>
        list(x.map((engine) => `${engine.name} ${size(engine.residentBytes)}`)),
      ),
    ],
    ['Low Power Mode', show(host.lowPowerMode, (on) => (on ? 'on' : 'off'))],
    ['Host notes', show(host.notes, list)],
    ['Ballast baseline', show(ballast.baselineBytes, size)],
    ['Ballast starter', ballast.starter],
    ['User wire limit', show(ballast.userWireLimitBytes, size)],
    ['Cap not applied', ballast.notApplied],
  ];
}

/** One block per row. A row that stores none of the values says so in one line. */
export function evidenceMarkdown(rows: readonly Evidence[]): string[] {
  return [
    '## Evidence',
    'What each record stores beside its result. None of it is a result. A value the record does not hold is left out.',
    ...rows.flatMap((row) => {
      const present = lines(row).filter(([, value]) => value !== undefined);
      return [
        `### ${row.id}: ${row.recipe}, ${row.workload}`,
        present.length > 0 ? table(['Evidence', 'Value'], present) : `Evidence: ${NOT_RECORDED}`,
      ];
    }),
  ];
}
