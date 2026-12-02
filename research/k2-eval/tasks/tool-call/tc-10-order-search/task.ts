import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { SEARCH_ORDERS, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-10-order-search',
  title: 'Filters with inclusive and exclusive bounds',
  category: 'tool-call',
  difficulty: 'hard',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [SEARCH_ORDERS],
  prompt:
    'List the refunded orders that were created in February 2027 and whose total was more ' +
    'than 50 euros, biggest first. Use one search.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    {
      name: 'search_orders',
      arguments: {
        status: 'refunded',
        created_from: '2027-02-01',
        created_before: '2027-03-01',
        min_total_cents: 5001,
        sort: 'total_desc',
      },
    },
  ]);
}
