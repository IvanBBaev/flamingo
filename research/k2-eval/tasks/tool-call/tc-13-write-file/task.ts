import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { READ_FILE, WRITE_FILE, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-13-write-file',
  title: 'Exact multi-line file content',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [READ_FILE, WRITE_FILE],
  prompt: `Create .gitattributes at the repository root. It must contain exactly these two lines,
each ending with a newline, and nothing else:

* text=auto eol=lf
*.png binary`,
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    {
      name: 'write_file',
      arguments: { path: '.gitattributes', content: '* text=auto eol=lf\n*.png binary\n' },
    },
  ]);
}
