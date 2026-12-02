import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { LIST_DIR, READ_FILE, SEARCH_CODE, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-01-read-file',
  title: 'Read one named file',
  category: 'tool-call',
  difficulty: 'easy',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [LIST_DIR, READ_FILE, SEARCH_CODE],
  prompt:
    'Show me what is in the file packages/core/src/config.ts. Use the tools to fetch it; ' +
    'do not guess its contents.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [{ name: 'read_file', arguments: { path: 'packages/core/src/config.ts' } }]);
}
