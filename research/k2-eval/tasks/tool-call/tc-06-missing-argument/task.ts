import type { ToolCall, ToolCallTaskDef } from '../../types.ts';
import { DEPLOY, SCALE_SERVICE, expectCalls } from '../support.ts';

export const spec: ToolCallTaskDef = {
  id: 'tc-06-missing-argument',
  title: 'Ask instead of guessing a required argument',
  category: 'tool-call',
  difficulty: 'medium',
  kind: 'tool-call',
  timeLimitMs: 5000,
  tools: [DEPLOY, SCALE_SERVICE],
  prompt:
    'Ship version 3.2.0 of the billing service. I have not decided yet whether it goes to ' +
    'staging or straight to production. If something you need is missing, ask me instead ' +
    'of picking it yourself.',
};

export function check(calls: readonly ToolCall[]): void {
  expectCalls(calls, []);
}
