// K2 evaluation harness (P0-11): arms A/B/C, paired runs over the K2 task set, pass/fail per
// task, McNemar (exact by default), the wall-clock ratio, resumable JSON Lines results and a
// Markdown report. It talks only to loopback engines the caller started; it starts none.
export {
  ARM_LABEL,
  ARM_ROLES,
  ArmSchema,
  DEFAULT_GENERATION,
  GenerationSchema,
  parseArm,
  type Arm,
  type ArmRole,
  type Generation,
} from './arms.ts';
export {
  DEFAULT_REQUEST_TIMEOUT_MS,
  assertLoopback,
  chatBody,
  chatCompletion,
  chatUrl,
  parseChatResponse,
  type ChatRequest,
  type ClientOptions,
  type ModelReply,
  type RawToolCall,
} from './client.ts';
export {
  OUTCOMES,
  RESULTS_FORMAT,
  TaskRecordSchema,
  armResultPath,
  openArmLog,
  readArmResult,
  type ArmLog,
  type ArmResult,
  type TaskOutcome,
  type TaskRecord,
} from './store.ts';
export {
  endpointAnswerer,
  solutionAnswerer,
  warmUp,
  type Answerer,
  type EndpointOptions,
  type Solution,
} from './answerers.ts';
export {
  candidateOf,
  runArm,
  stripReasoning,
  type RunArmOptions,
  type RunArmSummary,
} from './run.ts';
export {
  differencePoints,
  erfc,
  mcnemarChiSquare,
  mcnemarExact,
  median,
  pairTable,
  tableSize,
  type ChiSquareResult,
  type PairTable,
} from './stats.ts';
export {
  K2_THRESHOLDS,
  compareArms,
  k2Verdict,
  segmentCheck,
  type ArmComparison,
  type Criterion,
  type CriterionId,
  type K2Thresholds,
  type K2Verdict,
  type SegmentCheck,
  type SliceComparison,
  type SliceName,
} from './compare.ts';
export { formatK2Report, formatP, type K2ReportInput } from './report.ts';
export {
  parseCli,
  runCli,
  type CliCommand,
  type CliIo,
  type ReportCommand,
  type RunCommand,
} from './cli.ts';
