import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { DEPLOY, SCALE_SERVICE, SET_LOG_LEVEL, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-05-no-tool-needed',
  title: 'Answer without calling a tool',
  category: 'tool-call',
  difficulty: 'easy',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [DEPLOY, SCALE_SERVICE, SET_LOG_LEVEL],
  prompt:
    'Quick question before I change anything: in the log levels these tools support, is ' +
    'warn more or less severe than info? Just explain, do not change any service.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, []);
}
