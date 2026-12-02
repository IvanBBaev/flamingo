import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { DEPLOY, SCHEDULE_MAINTENANCE, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-07-maintenance-window',
  title: 'Time-zone and duration arithmetic in arguments',
  category: 'tool-call',
  difficulty: 'hard',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [DEPLOY, SCHEDULE_MAINTENANCE],
  prompt:
    'Book the database maintenance window: it starts at 22:45 Sofia local time on Sunday ' +
    '14 March 2027 and ends at 01:30 local time the next morning. Sofia is on UTC+2 in ' +
    'winter and only switches to summer time on 28 March.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, [
    {
      name: 'schedule_maintenance',
      arguments: { start: '2027-03-14T20:45:00Z', duration_minutes: 165 },
    },
  ]);
}
