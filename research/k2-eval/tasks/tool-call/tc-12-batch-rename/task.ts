import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { READ_FILE, RENAME_SYMBOLS, expectCalls, sortArg } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-12-batch-rename',
  title: 'Array of objects as one argument',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [READ_FILE, RENAME_SYMBOLS],
  prompt:
    'In src/cart.ts rename getTotal to computeTotal and cartItems to lineItems. The two ' +
    'renames must land together, otherwise the file does not compile in between.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(
    calls,
    [
      {
        name: 'rename_symbols',
        arguments: {
          file: 'src/cart.ts',
          renames: [
            { from: 'getTotal', to: 'computeTotal' },
            { from: 'cartItems', to: 'lineItems' },
          ],
        },
      },
    ],
    (call) => sortArg(call, 'renames'),
  );
}
