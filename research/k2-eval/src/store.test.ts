// Resumable results files: header and records round-trip, a torn last line is cut off, and a
// file of another arm, other settings or a duplicate task is refused.
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GENERATION, type Arm } from './arms.ts';
import { armResultPath, openArmLog, readArmResult, type TaskRecord } from './store.ts';

const ARM: Arm = { label: 'B-8GB', role: 'margin-reference', budgetGb: 8, model: 'dense.gguf' };

function record(taskId: string, passed: boolean): TaskRecord {
  return {
    taskId,
    category: 'strings',
    kind: 'module',
    passed,
    outcome: passed ? 'pass' : 'fail',
    answerMs: 12.5,
    testMs: 140,
    finishReason: 'stop',
    promptTokens: 10,
    completionTokens: 20,
    detail: passed ? '' : 'AssertionError: expected 1',
    reply: { content: '```ts\nexport {};\n```', toolCalls: [] },
  };
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'k2-store-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('results store', () => {
  it('creates the file with a header and appends records', async () => {
    expect(await readArmResult(dir, ARM.label)).toBeNull();
    const log = await openArmLog(join(dir, 'nested'), ARM, DEFAULT_GENERATION);
    expect(log.path).toBe(join(dir, 'nested', 'B-8GB.jsonl'));
    expect(log.result.records).toEqual([]);
    await log.append(record('str-01-word-wrap', true));
    await log.append(record('str-02-slugify', false));
    const lines = (await readFile(log.path, 'utf8')).trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0] as string)).toEqual({
      type: 'arm',
      format: 1,
      arm: ARM,
      generation: DEFAULT_GENERATION,
    });
    const result = await readArmResult(join(dir, 'nested'), ARM.label);
    expect(result?.records.map((r) => [r.taskId, r.passed])).toEqual([
      ['str-01-word-wrap', true],
      ['str-02-slugify', false],
    ]);
  });

  it('ignores a torn last line on read and cuts it off on reopen', async () => {
    const log = await openArmLog(dir, ARM, DEFAULT_GENERATION);
    await log.append(record('str-01-word-wrap', true));
    await appendFile(log.path, '{"type":"task","taskId":"str-02-sl');
    expect((await readArmResult(dir, ARM.label))?.records).toHaveLength(1);
    const reopened = await openArmLog(dir, ARM, DEFAULT_GENERATION);
    expect(reopened.result.records).toHaveLength(1);
    await reopened.append(record('str-02-slugify', true));
    const text = await readFile(log.path, 'utf8');
    expect(text).not.toContain('str-02-sl"');
    expect((await readArmResult(dir, ARM.label))?.records.map((r) => r.taskId)).toEqual([
      'str-01-word-wrap',
      'str-02-slugify',
    ]);
  });

  it('refuses to resume another arm or other generation settings', async () => {
    await openArmLog(dir, ARM, DEFAULT_GENERATION);
    await expect(
      openArmLog(dir, { ...ARM, model: 'other.gguf' }, DEFAULT_GENERATION),
    ).rejects.toThrow(/different arm/);
    await expect(openArmLog(dir, ARM, { ...DEFAULT_GENERATION, maxTokens: 8 })).rejects.toThrow(
      /other settings/,
    );
  });

  it('refuses a task recorded twice and a line that is not a task record', async () => {
    const log = await openArmLog(dir, ARM, DEFAULT_GENERATION);
    await log.append(record('str-01-word-wrap', true));
    await log.append(record('str-01-word-wrap', false));
    await expect(readArmResult(dir, ARM.label)).rejects.toThrow(/recorded twice/);
    await writeFile(
      log.path,
      `${JSON.stringify({ type: 'arm', format: 1, arm: ARM, generation: DEFAULT_GENERATION })}\n` +
        `${JSON.stringify({ type: 'task', ...record('x', true), passed: false })}\n`,
    );
    await expect(readArmResult(dir, ARM.label)).rejects.toThrow(/not a task record/);
  });

  it('refuses a record whose passed bit disagrees with its outcome', async () => {
    const log = await openArmLog(dir, ARM, DEFAULT_GENERATION);
    await expect(log.append({ ...record('x', true), outcome: 'timeout' })).rejects.toThrow();
  });

  it('keeps arm labels inside the results directory', () => {
    expect(() => armResultPath(dir, '../escape')).toThrow(/invalid arm label/);
    expect(() => armResultPath(dir, 'a/b')).toThrow(/invalid arm label/);
  });
});
