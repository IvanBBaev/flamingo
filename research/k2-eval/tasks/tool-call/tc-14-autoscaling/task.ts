import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { SCALE_SERVICE, SET_AUTOSCALING, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-14-autoscaling',
  title: 'Choose between two similar tools',
  category: 'tool-call',
  difficulty: 'easy',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [SCALE_SERVICE, SET_AUTOSCALING],
  prompt:
    'Let the search service grow and shrink with the load on its own: never fewer than 2 ' +
    'instances, never more than 8.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    {
      name: 'set_autoscaling',
      arguments: { service: 'search', min_replicas: 2, max_replicas: 8 },
    },
  ]);
}
