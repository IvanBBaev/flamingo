import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { CREATE_ALERT_RULE, SET_LOG_LEVEL, expectCalls, sortArg } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-09-alert-rule',
  title: 'Nested argument object',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [SET_LOG_LEVEL, CREATE_ALERT_RULE],
  prompt:
    'Create an alert named search-latency-high on the metric search.latency.p95_ms. It ' +
    'should fire once the value, averaged over 10 minutes, reaches 90 or more. Notify ' +
    '#oncall-search and ops@example.com.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(
    calls,
    [
      {
        name: 'create_alert_rule',
        arguments: {
          name: 'search-latency-high',
          metric: 'search.latency.p95_ms',
          condition: { operator: '>=', threshold: 90 },
          window_minutes: 10,
          notify: ['#oncall-search', 'ops@example.com'],
        },
      },
    ],
    (call) => sortArg(call, 'notify'),
  );
}
