// Resumable per-arm results: one JSON Lines file per arm, `<dir>/<label>.jsonl`. The first line
// describes the arm and its generation settings; every later line is one scored task. A run
// that is interrupted (even mid-line) resumes from the last complete line. Nothing is written
// outside the directory the caller passes.
import { appendFile, mkdir, readFile, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ARM_LABEL, ArmSchema, GenerationSchema, type Arm, type Generation } from './arms.ts';

/** Format version of the results file. */
export const RESULTS_FORMAT = 1;

/**
 * How a task ended. The four outcomes of the hidden test (`pass`, `fail`, `timeout`, `crash`)
 * plus `no-answer`: the endpoint gave no usable reply and the run was told to score that as a
 * fail instead of stopping. Only `pass` counts as passed.
 */
export const OUTCOMES = ['pass', 'fail', 'timeout', 'crash', 'no-answer'] as const;
export type TaskOutcome = (typeof OUTCOMES)[number];

const Count = z.number().int().nonnegative().nullable();

export const TaskRecordSchema = z
  .object({
    taskId: z.string().min(1),
    category: z.string().min(1),
    kind: z.enum(['module', 'tool-call']),
    /** The K2 bit: true only for `pass`. */
    passed: z.boolean(),
    outcome: z.enum(OUTCOMES),
    /** Wall-clock of the model request (the K2 wall-clock); the hidden test is not included. */
    answerMs: z.number().nonnegative(),
    /** Wall-clock of the hidden-test child process. */
    testMs: z.number().nonnegative(),
    finishReason: z.string().nullable(),
    promptTokens: Count,
    completionTokens: Count,
    /** Assertion message, error or crash tail (truncated). */
    detail: z.string(),
    /** The raw reply, kept as the run's raw data; `null` for `no-answer`. */
    reply: z
      .object({
        content: z.string(),
        toolCalls: z.array(
          z.object({ function: z.object({ name: z.string(), arguments: z.string() }) }),
        ),
      })
      .nullable(),
  })
  .strict()
  .refine((record) => record.passed === (record.outcome === 'pass'), {
    message: 'passed must be true exactly when outcome is pass',
  });

export type TaskRecord = z.infer<typeof TaskRecordSchema>;

const HeaderSchema = z
  .object({
    type: z.literal('arm'),
    format: z.literal(RESULTS_FORMAT),
    arm: ArmSchema,
    generation: GenerationSchema,
  })
  .strict();

/** Everything recorded for one arm: the arm, its settings and the scored tasks in run order. */
export type ArmResult = {
  readonly arm: Arm;
  readonly generation: Generation;
  readonly records: readonly TaskRecord[];
};

/** `<dir>/<label>.jsonl`; the label pattern keeps it inside `dir`. */
export function armResultPath(dir: string, label: string): string {
  if (!ARM_LABEL.test(label)) throw new TypeError(`invalid arm label: ${label}`);
  return join(dir, `${label}.jsonl`);
}

type Parsed = {
  readonly result: ArmResult;
  /** Byte length of the complete lines; a torn last line starts here. */
  readonly completeBytes: number;
  readonly torn: boolean;
};

function parseLog(path: string, text: string): Parsed {
  const lastNewline = text.lastIndexOf('\n');
  const complete = text.slice(0, lastNewline + 1);
  const torn = lastNewline + 1 < text.length;
  const lines = complete.split('\n').filter((line) => line.trim() !== '');
  const first = lines[0];
  if (first === undefined) throw new Error(`${path}: no header line`);
  const header = HeaderSchema.safeParse(JSON.parse(first));
  if (!header.success) throw new Error(`${path}: invalid header: ${header.error.message}`);
  const seen = new Set<string>();
  const records = lines.slice(1).map((line, index) => {
    const body = JSON.parse(line) as Record<string, unknown>;
    const { type, ...rest } = body;
    const record = TaskRecordSchema.safeParse(rest);
    if (type !== 'task' || !record.success) {
      throw new Error(`${path}: line ${index + 2} is not a task record`);
    }
    if (seen.has(record.data.taskId)) {
      throw new Error(`${path}: task ${record.data.taskId} is recorded twice`);
    }
    seen.add(record.data.taskId);
    return record.data;
  });
  return {
    result: { arm: header.data.arm, generation: header.data.generation, records },
    completeBytes: Buffer.byteLength(complete),
    torn,
  };
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Reads an arm's results; `null` if the arm has no file yet. A torn last line is ignored. */
export async function readArmResult(dir: string, label: string): Promise<ArmResult | null> {
  const path = armResultPath(dir, label);
  const text = await readText(path);
  return text === null ? null : parseLog(path, text).result;
}

export type ArmLog = {
  readonly path: string;
  /** What is already recorded (empty for a new arm). */
  readonly result: ArmResult;
  /** Appends one scored task as a complete line. */
  append(record: TaskRecord): Promise<void>;
};

/**
 * Opens (or creates) the arm's results file for appending. An existing file must describe the
 * same arm with the same generation settings; otherwise the run is refused, because mixing
 * settings inside one arm would break the pairing. A torn last line is cut off first.
 */
export async function openArmLog(dir: string, arm: Arm, generation: Generation): Promise<ArmLog> {
  const path = armResultPath(dir, arm.label);
  await mkdir(dir, { recursive: true });
  const text = await readText(path);
  let result: ArmResult;
  if (text === null) {
    const header = { type: 'arm', format: RESULTS_FORMAT, arm, generation };
    await writeFile(path, `${JSON.stringify(header)}\n`, { flag: 'wx' });
    result = { arm, generation, records: [] };
  } else {
    const parsed = parseLog(path, text);
    if (!isDeepStrictEqual(parsed.result.arm, arm)) {
      throw new Error(`${path} belongs to a different arm: ${JSON.stringify(parsed.result.arm)}`);
    }
    if (!isDeepStrictEqual(parsed.result.generation, generation)) {
      throw new Error(
        `${path} was recorded with other settings: ${JSON.stringify(parsed.result.generation)}`,
      );
    }
    if (parsed.torn) await truncate(path, parsed.completeBytes);
    result = parsed.result;
  }
  return {
    path,
    result,
    append: async (record) => {
      const line = JSON.stringify({ type: 'task', ...TaskRecordSchema.parse(record) });
      await appendFile(path, `${line}\n`);
    },
  };
}
