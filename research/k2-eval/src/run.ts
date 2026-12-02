// Runs one arm over the task set, serially: ask -> candidate -> hidden test -> record. Each
// scored task is appended to the arm's results file at once, so an interrupted run resumes
// where it stopped and never asks the model twice for the same task.
import { performance } from 'node:perf_hooks';
import {
  TASKS,
  extractCode,
  runHiddenTest,
  toToolCalls,
  writeCandidate,
  type TaskSpec,
} from '../tasks/index.ts';
import { DEFAULT_GENERATION, parseArm, type Arm, type Generation } from './arms.ts';
import { endpointAnswerer, warmUp, type Answerer, type EndpointOptions } from './answerers.ts';
import type { ModelReply } from './client.ts';
import { openArmLog, type ArmResult, type TaskRecord } from './store.ts';

const DETAIL_LIMIT = 2000;

export type RunArmOptions = {
  readonly arm: Arm;
  /** Directory that holds `<label>.jsonl`; created if missing. Nothing is written elsewhere. */
  readonly resultsDir: string;
  /** Defaults to every task (coding tasks and the tool-call slice). */
  readonly tasks?: readonly TaskSpec[];
  readonly generation?: Generation;
  /** Loopback API base of the arm's engine, e.g. `http://127.0.0.1:8080/v1`. */
  readonly baseUrl?: string;
  /** Scripted answers instead of an endpoint (dry runs and tests). */
  readonly answer?: Answerer;
  readonly requestTimeoutMs?: number;
  /**
   * When the endpoint gives no usable reply: `stop` (default) throws, so the run can be fixed
   * and resumed; `fail` records the task as `no-answer` and goes on.
   */
  readonly onAnswerError?: 'stop' | 'fail';
  /** Send one unscored request first (endpoint arms only). Default true. */
  readonly warmup?: boolean;
  /** Clock in milliseconds; defaults to `performance.now`. */
  readonly now?: () => number;
  /** Checked between tasks; an abort stops the run after the current task. */
  readonly signal?: AbortSignal;
  readonly onTask?: (record: TaskRecord, done: number, total: number) => void;
};

export type RunArmSummary = {
  readonly path: string;
  /** Every record of the arm, the resumed ones included. */
  readonly result: ArmResult;
  /** Tasks scored by this call. */
  readonly ran: number;
  /** Tasks skipped because they were already recorded. */
  readonly skipped: number;
  /** True if `signal` stopped the run before every task was recorded. */
  readonly stopped: boolean;
};

/**
 * Removes reasoning blocks (`<think>...</think>`, or an unclosed one cut off by `max_tokens`)
 * so a fenced block inside the reasoning is not taken for the answer.
 */
export function stripReasoning(content: string): string {
  return content.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '');
}

/** The candidate `writeCandidate` expects for `task`, from a reply. */
export function candidateOf(
  task: TaskSpec,
  reply: ModelReply,
): string | ReturnType<typeof toToolCalls> {
  return task.kind === 'tool-call'
    ? toToolCalls(reply.toolCalls)
    : extractCode(stripReasoning(reply.content));
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

async function score(task: TaskSpec, reply: ModelReply, answerMs: number): Promise<TaskRecord> {
  const candidate = await writeCandidate(task, candidateOf(task, reply));
  try {
    const result = await runHiddenTest(task, candidate.path);
    return {
      taskId: task.id,
      category: task.category,
      kind: task.kind,
      passed: result.passed,
      outcome: result.outcome,
      answerMs,
      testMs: result.durationMs,
      finishReason: reply.finishReason,
      promptTokens: reply.promptTokens,
      completionTokens: reply.completionTokens,
      detail: result.detail.slice(0, DETAIL_LIMIT),
      reply: { content: reply.content, toolCalls: [...reply.toolCalls] },
    };
  } finally {
    await candidate.dispose();
  }
}

/** Runs (or resumes) one arm. Serial by design: K2 measures one engine at a time. */
export async function runArm(options: RunArmOptions): Promise<RunArmSummary> {
  const arm = parseArm(options.arm);
  const generation = options.generation ?? DEFAULT_GENERATION;
  const tasks = options.tasks ?? TASKS;
  const now = options.now ?? (() => performance.now());
  let endpoint: EndpointOptions | undefined;
  let answer = options.answer;
  if (answer === undefined) {
    if (options.baseUrl === undefined) throw new TypeError('runArm needs baseUrl or answer');
    endpoint = {
      baseUrl: options.baseUrl,
      model: arm.model,
      generation,
      timeoutMs: options.requestTimeoutMs,
    };
    answer = endpointAnswerer(endpoint);
  }

  const log = await openArmLog(options.resultsDir, arm, generation);
  const records = [...log.result.records];
  const recorded = new Set(records.map((record) => record.taskId));
  const pending = tasks.filter((task) => !recorded.has(task.id));
  const skipped = tasks.length - pending.length;
  let ran = 0;
  let stopped = false;

  if (endpoint !== undefined && pending.length > 0 && options.warmup !== false) {
    await warmUp(endpoint, options.signal);
  }

  for (const task of pending) {
    if (isAborted(options.signal)) {
      stopped = true;
      break;
    }
    const started = now();
    let reply: ModelReply | undefined;
    let failure: unknown;
    try {
      reply = await answer(task, options.signal);
    } catch (error: unknown) {
      failure = error;
    }
    const answerMs = Math.max(0, now() - started);
    if (isAborted(options.signal) && reply === undefined) {
      stopped = true;
      break;
    }
    let record: TaskRecord;
    if (reply !== undefined) {
      record = await score(task, reply, answerMs);
    } else if (options.onAnswerError === 'fail') {
      record = {
        taskId: task.id,
        category: task.category,
        kind: task.kind,
        passed: false,
        outcome: 'no-answer',
        answerMs,
        testMs: 0,
        finishReason: null,
        promptTokens: null,
        completionTokens: null,
        detail: errorText(failure).slice(0, DETAIL_LIMIT),
        reply: null,
      };
    } else {
      throw new Error(`arm ${arm.label}, task ${task.id}: no answer: ${errorText(failure)}`, {
        cause: failure,
      });
    }
    await log.append(record);
    records.push(record);
    ran += 1;
    options.onTask?.(record, skipped + ran, tasks.length);
  }

  return { path: log.path, result: { arm, generation, records }, ran, skipped, stopped };
}
