import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { SET_LOG_LEVEL, SET_TIMEOUT, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-08-log-level',
  title: 'Map an intent onto an enum value',
  category: 'tool-call',
  difficulty: 'easy',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [SET_TIMEOUT, SET_LOG_LEVEL],
  prompt:
    'The auth service floods the log with routine messages. From now on it should only ' +
    'log warnings and errors.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [{ name: 'set_log_level', arguments: { service: 'auth', level: 'warn' } }]);
}
