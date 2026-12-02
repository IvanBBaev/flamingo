import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { LIST_DIR, READ_FILE, RUN_TESTS, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-11-parallel-calls',
  title: 'Two independent calls in one turn',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [LIST_DIR, READ_FILE, RUN_TESTS],
  prompt:
    'Run the tests under packages/api and, in the same turn, show me packages/api/package.json ' +
    'so I can check the test script while they run.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    { name: 'run_tests', arguments: { path: 'packages/api' } },
    { name: 'read_file', arguments: { path: 'packages/api/package.json' } },
  ]);
}
