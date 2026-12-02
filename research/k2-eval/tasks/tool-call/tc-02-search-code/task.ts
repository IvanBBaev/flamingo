import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { LIST_DIR, READ_FILE, SEARCH_CODE, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-02-search-code',
  title: 'Search with a file-type filter',
  category: 'tool-call',
  difficulty: 'easy',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [LIST_DIR, READ_FILE, SEARCH_CODE],
  prompt:
    'Find every place in our TypeScript sources that calls retryWithBackoff( — only .ts ' +
    'files, I do not care about the docs or the JSON fixtures. Make one search.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    { name: 'search_code', arguments: { query: 'retryWithBackoff(', file_type: 'ts' } },
  ]);
}
