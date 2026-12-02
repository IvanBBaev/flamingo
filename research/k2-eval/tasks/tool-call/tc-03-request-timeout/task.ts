import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { SET_LOG_LEVEL, SET_TIMEOUT, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-03-request-timeout',
  title: 'Convert units into a tool argument',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [SET_LOG_LEVEL, SET_TIMEOUT],
  prompt:
    'Checkout requests keep getting cut off during the bank redirect. Raise the request ' +
    'timeout of the checkout service to two and a half minutes.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    { name: 'set_request_timeout', arguments: { service: 'checkout', seconds: 150 } },
  ]);
}
