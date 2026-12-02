// Child-process entry of the hidden-test runner: `node runner.ts <task.ts> <candidate>`.
// Started by `runHiddenTest` (./harness.ts) with a time limit; never imported.
// The pass line carries a nonce from the environment, which is removed before the candidate
// loads, so a candidate that prints or exits early cannot fake a pass.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { NONCE_ENV, RESULT_TAG, type RunnerLine } from './protocol.ts';
import type { ModuleCheck, TaskDef, ToolCallCheck } from './types.ts';

const ToolCalls = z.array(
  z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) }).strict(),
);

type TaskModule = {
  readonly spec: TaskDef;
  readonly check: ModuleCheck | ToolCallCheck;
};

/** Prints the result line, then exits even if the candidate left timers or handles open. */
function report(nonce: string, line: RunnerLine): void {
  process.stdout.write(`${RESULT_TAG} ${nonce} ${JSON.stringify(line)}\n`, () => {
    process.exit(line.verdict === 'pass' ? 0 : 1);
  });
}

async function main(): Promise<void> {
  const nonce = process.env[NONCE_ENV] ?? '';
  delete process.env[NONCE_ENV];
  const [taskFile, candidate] = process.argv.slice(2);
  if (nonce === '' || taskFile === undefined || candidate === undefined) {
    process.stderr.write('usage: K2_RESULT_NONCE=<nonce> node runner.ts <task.ts> <candidate>\n');
    process.exitCode = 2;
    return;
  }
  const task = (await import(pathToFileURL(taskFile).href)) as TaskModule;
  try {
    if (task.spec.kind === 'tool-call') {
      const calls = ToolCalls.parse(JSON.parse(await readFile(candidate, 'utf8')));
      await (task.check as ToolCallCheck)(calls);
    } else {
      const mod = (await import(pathToFileURL(candidate).href)) as Record<string, unknown>;
      await (task.check as ModuleCheck)(mod);
    }
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    report(nonce, { verdict: 'fail', detail: detail.slice(0, 2000) });
    return;
  }
  report(nonce, { verdict: 'pass', detail: '' });
}

await main();
