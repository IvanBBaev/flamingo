import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { CREATE_ISSUE, SEARCH_CODE, expectCalls, sortArg } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-04-two-issues',
  title: 'Split a report into two issues',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [CREATE_ISSUE, SEARCH_CODE],
  prompt: `File these two problems from the QA notes as separate issues, using the titles given.

1. Title "Refund button overlaps the order total on narrow screens". It is a UI problem in
   the payments screen; labels ui and payments; priority low.
2. Title "Refund API returns 500 for partially shipped orders". Backend and payments;
   customers are blocked, so priority high.`,
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(
    calls,
    [
      {
        name: 'create_issue',
        arguments: {
          title: 'Refund button overlaps the order total on narrow screens',
          labels: ['payments', 'ui'],
          priority: 'low',
        },
      },
      {
        name: 'create_issue',
        arguments: {
          title: 'Refund API returns 500 for partially shipped orders',
          labels: ['backend', 'payments'],
          priority: 'high',
        },
      },
    ],
    (call) => sortArg(call, 'labels'),
  );
}
