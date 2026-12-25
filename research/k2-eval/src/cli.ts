// Command line for the owner-run K2 experiment (P0-13). The engines are started by the caller;
// this only asks them, scores and summarises:
//
//   node research/k2-eval/src/cli.ts run --dir <results> --label A-8GB --role candidate \
//     --budget 8 --model <model> --base-url http://127.0.0.1:<port>/v1 [--max-tokens 4096]
//     [--seed n] [--timeout-ms n] [--on-error stop|fail] [--tasks id,id,...] [--no-warmup]
//   node research/k2-eval/src/cli.ts report --dir <results> --verdict A-8GB:B-8GB \
//     [--verdict A-12GB:B-12GB] [--segment A-16GB:C-16GB] [--title text]
//
// `--budget` only labels the arm. The cap comes from `memfit hold --enforced <GB>`: start it in
// another terminal, wait until it says the cap is held, then start the engine, then `run`. Stop
// the engine before the hold.
//
// `run` resumes from `<dir>/<label>.jsonl`; Ctrl-C stops after the current task.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { TASKS, getTask } from '../tasks/index.ts';
import { ARM_ROLES, DEFAULT_GENERATION, parseArm, type Arm, type Generation } from './arms.ts';
import { k2Verdict, segmentCheck } from './compare.ts';
import { formatK2Report } from './report.ts';
import { runArm, type RunArmOptions } from './run.ts';
import { readArmResult, type ArmResult } from './store.ts';

export type RunCommand = {
  readonly command: 'run';
  readonly dir: string;
  readonly arm: Arm;
  readonly baseUrl: string;
  readonly generation: Generation;
  readonly taskIds: readonly string[] | null;
  readonly requestTimeoutMs: number | undefined;
  readonly onAnswerError: 'stop' | 'fail';
  readonly warmup: boolean;
};

export type ReportCommand = {
  readonly command: 'report';
  readonly dir: string;
  /** `[candidate, reference]` label pairs. */
  readonly verdicts: readonly (readonly [string, string])[];
  /** `[candidate, segment]` label pairs. */
  readonly segments: readonly (readonly [string, string])[];
  readonly title: string | undefined;
};

export type CliCommand = RunCommand | ReportCommand;

function required(values: Record<string, unknown>, name: string): string {
  const value = values[name];
  if (typeof value !== 'string' || value === '') throw new Error(`--${name} is required`);
  return value;
}

function integer(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`--${name} must be an integer`);
  return parsed;
}

function pairs(values: readonly string[] | undefined, name: string): [string, string][] {
  return (values ?? []).map((value) => {
    const [left, right, ...rest] = value.split(':');
    if (left === undefined || right === undefined || left === '' || right === '' || rest.length) {
      throw new Error(`--${name} takes <label>:<label>, got ${value}`);
    }
    return [left, right];
  });
}

/** Parses the command line (without `node` and the script path). */
export function parseCli(argv: readonly string[]): CliCommand {
  const [command, ...rest] = argv;
  if (command === 'run') {
    const { values } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: false,
      options: {
        dir: { type: 'string' },
        label: { type: 'string' },
        role: { type: 'string' },
        budget: { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        'max-tokens': { type: 'string' },
        seed: { type: 'string' },
        'timeout-ms': { type: 'string' },
        'on-error': { type: 'string' },
        tasks: { type: 'string' },
        'no-warmup': { type: 'boolean' },
      },
    });
    const role = required(values, 'role');
    if (!(ARM_ROLES as readonly string[]).includes(role)) {
      throw new Error(`--role must be one of ${ARM_ROLES.join(', ')}`);
    }
    const budget = values.budget === undefined ? null : Number(values.budget);
    const onError = values['on-error'] ?? 'stop';
    if (onError !== 'stop' && onError !== 'fail')
      throw new Error('--on-error must be stop or fail');
    return {
      command: 'run',
      dir: required(values, 'dir'),
      arm: parseArm({
        label: required(values, 'label'),
        role,
        budgetGb: budget,
        model: required(values, 'model'),
      }),
      baseUrl: required(values, 'base-url'),
      generation: {
        ...DEFAULT_GENERATION,
        maxTokens: integer(values['max-tokens'], 'max-tokens') ?? DEFAULT_GENERATION.maxTokens,
        seed: integer(values.seed, 'seed') ?? null,
      },
      taskIds: values.tasks === undefined ? null : values.tasks.split(',').filter(Boolean),
      requestTimeoutMs: integer(values['timeout-ms'], 'timeout-ms'),
      onAnswerError: onError,
      warmup: values['no-warmup'] !== true,
    };
  }
  if (command === 'report') {
    const { values } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: false,
      options: {
        dir: { type: 'string' },
        verdict: { type: 'string', multiple: true },
        segment: { type: 'string', multiple: true },
        title: { type: 'string' },
      },
    });
    const verdicts = pairs(values.verdict, 'verdict');
    if (verdicts.length === 0) throw new Error('report needs at least one --verdict A:B');
    return {
      command: 'report',
      dir: required(values, 'dir'),
      verdicts,
      segments: pairs(values.segment, 'segment'),
      title: values.title,
    };
  }
  throw new Error('usage: cli.ts run ... | cli.ts report ... (see the header of cli.ts)');
}

export type CliIo = {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly signal?: AbortSignal;
};

async function loadArm(dir: string, label: string): Promise<ArmResult> {
  const result = await readArmResult(dir, label);
  if (result === null) throw new Error(`no results for arm ${label} in ${dir}`);
  return result;
}

/** Runs one parsed command; returns the process exit code. */
export async function runCli(command: CliCommand, io: CliIo): Promise<number> {
  if (command.command === 'run') {
    const tasks = command.taskIds === null ? TASKS : command.taskIds.map(getTask);
    const options: RunArmOptions = {
      arm: command.arm,
      resultsDir: command.dir,
      tasks,
      generation: command.generation,
      baseUrl: command.baseUrl,
      requestTimeoutMs: command.requestTimeoutMs,
      onAnswerError: command.onAnswerError,
      warmup: command.warmup,
      signal: io.signal,
      onTask: (record, done, total) =>
        io.err(
          `[${done}/${total}] ${record.taskId}: ${record.outcome} (${Math.round(record.answerMs)} ms)\n`,
        ),
    };
    const summary = await runArm(options);
    const passed = summary.result.records.filter((record) => record.passed).length;
    io.out(
      `${command.arm.label}: ${summary.result.records.length}/${tasks.length} scored ` +
        `(${summary.ran} now, ${summary.skipped} resumed), ${passed} passed -> ${summary.path}\n`,
    );
    return summary.stopped ? 130 : 0;
  }
  const loaded = new Map<string, ArmResult>();
  const load = async (label: string): Promise<ArmResult> => {
    const cached = loaded.get(label);
    if (cached !== undefined) return cached;
    const result = await loadArm(command.dir, label);
    loaded.set(label, result);
    return result;
  };
  const verdicts = [];
  for (const [a, b] of command.verdicts) verdicts.push(k2Verdict(await load(a), await load(b)));
  const segmentChecks = [];
  for (const [a, c] of command.segments)
    segmentChecks.push(segmentCheck(await load(a), await load(c)));
  io.out(
    formatK2Report({ title: command.title, arms: [...loaded.values()], verdicts, segmentChecks }),
  );
  return 0;
}

function isEntry(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) {
  const controller = new AbortController();
  process.once('SIGINT', () => {
    process.stderr.write('stopping after the current task...\n');
    controller.abort();
  });
  try {
    const code = await runCli(parseCli(process.argv.slice(2)), {
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
      signal: controller.signal,
    });
    process.exitCode = code;
  } catch (error: unknown) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
