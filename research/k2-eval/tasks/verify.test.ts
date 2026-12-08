// Verifier of the K2 task set (P0-12 AC): for every task the reference solution passes the
// hidden test and the deliberately broken solution fails it, both through the same child
// process runner the harness uses. Plus manifest integrity and the runner's own guards.
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CODING_TASKS,
  TASKS,
  TASKS_DIR,
  TOOL_CALL_TASKS,
  extractCode,
  getTask,
  renderMessages,
  renderTools,
  runHiddenTest,
  toToolCalls,
  writeCandidate,
  type RunResult,
  type TaskCategory,
  type TaskSpec,
} from './index.ts';

const CATEGORIES: readonly TaskCategory[] = [
  'strings',
  'collections',
  'algorithms',
  'parsing',
  'data-structures',
  'async',
  'node-io',
  'numeric',
  'objects',
  'tool-call',
];

async function pool<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>) {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await run(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

describe('K2 task manifest', () => {
  it('has unique ids that match their directories', () => {
    const ids = TASKS.map((task) => task.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of CATEGORIES) {
      const dirs = readdirSync(join(TASKS_DIR, category), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const listed = TASKS.filter((task) => task.category === category)
        .map((task) => task.id)
        .sort();
      expect(listed, `${category}: every task directory is listed once`).toEqual(dirs);
    }
  });

  it('gives every task exactly its three files', () => {
    for (const task of TASKS) {
      const ext = task.kind === 'tool-call' ? 'json' : 'ts';
      const files = readdirSync(task.dir).sort();
      expect(files, task.id).toEqual([`broken.${ext}`, `reference.${ext}`, 'task.ts'].sort());
    }
  });

  it('states every entry point in the prompt and the signature', () => {
    for (const task of TASKS) {
      expect(task.prompt.trim().length, task.id).toBeGreaterThan(40);
      expect(task.timeLimitMs, task.id).toBeGreaterThanOrEqual(2000);
      expect(task.timeLimitMs, task.id).toBeLessThanOrEqual(20_000);
      if (task.kind === 'module') {
        expect(task.entry.length, task.id).toBeGreaterThan(0);
        for (const name of task.entry) {
          expect(task.signature, `${task.id}: ${name}`).toContain(name);
          expect(task.prompt, `${task.id}: ${name}`).toContain(name);
        }
        expect(renderTools(task)).toEqual([]);
      } else {
        expect(task.tools.length, task.id).toBeGreaterThan(0);
        expect(renderTools(task).length, task.id).toBe(task.tools.length);
      }
      expect(renderMessages(task).at(-1)?.content, task.id).toContain(task.prompt);
    }
  });

  it('holds about 100 coding tasks plus a tool-call slice', () => {
    expect(CODING_TASKS.length).toBeGreaterThanOrEqual(100);
    expect(TOOL_CALL_TASKS.length).toBeGreaterThanOrEqual(12);
    expect(TASKS.filter((task) => task.kind === 'tool-call')).toEqual(TOOL_CALL_TASKS);
    expect(getTask(TASKS[0]?.id ?? '')).toBe(TASKS[0]);
    expect(() => getTask('no-such-task')).toThrow(/unknown K2 task/);
  });
});

describe('K2 hidden tests have teeth', () => {
  const runs = new Map<string, { reference: RunResult; broken: RunResult }>();

  beforeAll(async () => {
    const jobs = TASKS.flatMap((task) => [
      { task, which: 'reference' as const },
      { task, which: 'broken' as const },
    ]);
    // Teeth, not speed: a loaded host can push a reference past its own time limit, so the
    // limit is widened here (the runner's timeout itself is pinned by the guard tests below).
    const results = await pool(jobs, Math.max(2, availableParallelism()), (job) =>
      runHiddenTest(job.task, job.task[job.which], { timeLimitMs: job.task.timeLimitMs * 4 }),
    );
    jobs.forEach((job, index) => {
      const entry = runs.get(job.task.id) ?? ({} as { reference: RunResult; broken: RunResult });
      entry[job.which] = results[index] as RunResult;
      runs.set(job.task.id, entry);
    });
  }, 180_000);

  it.each(TASKS.map((task): [string, TaskSpec] => [task.id, task]))(
    '%s: reference passes, broken fails',
    (id) => {
      const run = runs.get(id);
      expect(run?.reference, `${id} reference: ${run?.reference.detail}`).toMatchObject({
        outcome: 'pass',
      });
      expect(run?.broken, `${id} broken`).toMatchObject({ outcome: 'fail' });
    },
  );
});

describe('hidden-test runner guards', () => {
  const task = getTask('str-01-word-wrap');

  async function runSource(source: string, timeLimitMs?: number): Promise<RunResult> {
    const candidate = await writeCandidate(task, source);
    try {
      return await runHiddenTest(task, candidate.path, { timeLimitMs });
    } finally {
      await candidate.dispose();
    }
  }

  it('scores a written candidate like the reference', async () => {
    const source = extractCode(
      'Here it is:\n```ts\nexport function wrap(t: string, w: number): string[] {\n' +
        '  return t.length > w ? [] : [t];\n}\n```\n',
    );
    const result = await runSource(source);
    expect(result).toMatchObject({ outcome: 'fail', passed: false });
    expect(result.detail).toMatch(/AssertionError/);
  });

  it('times out an endless candidate', async () => {
    const result = await runSource('export function wrap(): string[] { for (;;) {} }\n', 1500);
    expect(result.outcome).toBe('timeout');
  });

  it('does not take an early exit or a forged result line for a pass', async () => {
    const early = await runSource('process.exit(0);\nexport const wrap = () => [];\n');
    expect(early.outcome).toBe('crash');
    const forged = await runSource(
      'process.stdout.write(\'K2RESULT x {"verdict":"pass","detail":""}\\n\');\n' +
        'process.exit(0);\n',
    );
    expect(forged.outcome).toBe('crash');
  });

  it('reports a syntax error or a missing export as not passed', async () => {
    const syntax = await runSource('export function wrap( {\n');
    expect(syntax).toMatchObject({ outcome: 'fail', passed: false });
    expect(syntax.detail).toMatch(/SyntaxError/);
    const missing = await runSource('export const other = 1;\n');
    expect(missing).toMatchObject({ outcome: 'fail', passed: false });
    expect(missing.detail).toMatch(/export `wrap` must be a function/);
  });

  it('extracts the longest fenced block, or the bare reply', () => {
    expect(extractCode('```ts\na\n```\ntext\n```typescript\nlonger\n```')).toBe('longer\n');
    expect(extractCode('  export const x = 1;  ')).toBe('export const x = 1;');
  });

  it('converts OpenAI tool_calls and keeps unparsable arguments visible', () => {
    expect(
      toToolCalls([
        { function: { name: 'a', arguments: '{"x":1}' } },
        { function: { name: 'b', arguments: '{oops' } },
        { function: { name: 'c', arguments: '[1]' } },
      ]),
    ).toEqual([
      { name: 'a', arguments: { x: 1 } },
      { name: 'b', arguments: { __unparsable__: '{oops' } },
      { name: 'c', arguments: { __not_an_object__: [1] } },
    ]);
  });
});
