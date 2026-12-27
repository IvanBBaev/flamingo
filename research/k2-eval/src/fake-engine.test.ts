// The endpoint path against a real FakeEngine child process on loopback: warm-up, request,
// parsing, wall-clock, token usage and scoring. FakeEngine answers with deterministic filler
// and ignores tools, so a coding task fails and the no-tool-needed task passes.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeEngine, type FakeEngineHandle } from '@memfit/engine-fake';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTask } from '../tasks/index.ts';
import type { Arm } from './arms.ts';
import { parseCli, runCli } from './cli.ts';
import { chatCompletion } from './client.ts';
import { runArm } from './run.ts';

// The hook starts a FakeEngine child process and names its own limit.
// On a host whose load is above its core count that limit is six times wider; on a quiet host
// it is unchanged.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const ARM: Arm = { label: 'A-fake', role: 'candidate', budgetGb: 8, model: 'fake' };
const GENERATION = { temperature: 0, maxTokens: 8, seed: 1 } as const;

let engine: FakeEngineHandle;
let dir: string;

beforeAll(async () => {
  engine = await startFakeEngine({ decodeRate: 2000, prefillRate: 100_000 }, { spawn });
  dir = await mkdtemp(join(tmpdir(), 'k2-fake-'));
}, within(20_000));

afterAll(async () => {
  await engine.stop();
  await rm(dir, { recursive: true, force: true });
});

describe('k2-eval against FakeEngine (child process, loopback)', () => {
  it('talks to the child over loopback and parses its reply', async () => {
    expect(engine.pid).not.toBe(process.pid);
    expect(new URL(engine.url).hostname).toBe('127.0.0.1');
    const reply = await chatCompletion(`${engine.url}/v1`, {
      model: 'fake',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [],
      generation: GENERATION,
    });
    expect(reply.completionTokens).toBe(8);
    expect(reply.promptTokens).toBeGreaterThan(0);
    expect(reply.finishReason).toBe('length');
    expect(reply.toolCalls).toEqual([]);
  });

  it('runs an arm end to end and records wall-clock and usage', async () => {
    const tasks = [getTask('str-01-word-wrap'), getTask('tc-05-no-tool-needed')];
    const summary = await runArm({
      arm: ARM,
      resultsDir: dir,
      tasks,
      generation: GENERATION,
      baseUrl: `${engine.url}/v1`,
    });
    expect(summary).toMatchObject({ ran: 2, skipped: 0, stopped: false });
    const [coding, tool] = summary.result.records;
    expect(coding).toMatchObject({
      taskId: 'str-01-word-wrap',
      passed: false,
      completionTokens: 8,
    });
    expect(coding?.outcome).not.toBe('pass');
    expect(tool).toMatchObject({ taskId: 'tc-05-no-tool-needed', passed: true, outcome: 'pass' });
    for (const record of summary.result.records) {
      expect(record.answerMs).toBeGreaterThan(0);
      expect(record.finishReason).toBe('length');
    }
  });

  it('runs and reports through the command line', async () => {
    const out: string[] = [];
    const io = { out: (text: string) => out.push(text), err: () => undefined };
    const base = ['--dir', dir, '--budget', '8', '--base-url', `${engine.url}/v1`];
    const tasks = ['--tasks', 'tc-05-no-tool-needed', '--max-tokens', '8', '--no-warmup'];
    const run = (label: string, role: string): Promise<number> =>
      runCli(
        parseCli(['run', ...base, '--label', label, '--role', role, '--model', 'fake', ...tasks]),
        io,
      );
    expect(await run('A-cli', 'candidate')).toBe(0);
    expect(await run('B-cli', 'margin-reference')).toBe(0);
    expect(out.join('')).toContain('A-cli: 1/1 scored (1 now, 0 resumed), 1 passed');
    out.length = 0;
    expect(await runCli(parseCli(['report', '--dir', dir, '--verdict', 'A-cli:B-cli']), io)).toBe(
      0,
    );
    const report = out.join('');
    expect(report).toContain('## K2 at 8 GB: A-cli vs B-cli: FAIL');
    expect(report).toContain('#### Tool-call slice (not gated): 1 of 14 tasks paired');
  });
});
