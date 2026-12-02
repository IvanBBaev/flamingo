import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-01-duration',
  title: 'Compact duration to seconds',
  category: 'parsing',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['parseDuration'],
  signature: 'export function parseDuration(text: string): number;',
  prompt: `Implement \`parseDuration(text)\`, which converts a compact duration such as \`1h30m\` into
a whole number of seconds.

- The text is one or more parts with nothing between them. A part is an integer (one or more
  ASCII digits, leading zeros allowed) directly followed by a unit letter.
- Units: \`d\` = 86400 s, \`h\` = 3600 s, \`m\` = 60 s, \`s\` = 1 s. Lower case only.
- Each unit may appear at most once, and units must appear in the order d, h, m, s (any of
  them may be left out).
- Return the sum of all parts in seconds. A value may exceed the next unit (\`90m\` is valid).
- Throw an \`Error\` for anything else: the empty string, whitespace anywhere, signs, decimal
  points, unknown units, a unit without a number, a number without a unit, a repeated unit
  or units out of order.`,
};

type Parse = (text: string) => number;

export async function check(mod: CandidateModule): Promise<void> {
  const parse = fn<Parse>(mod, 'parseDuration');
  eq(parse('1h30m'), 5400, '1h30m');
  eq(parse('2d'), 172800, '2d');
  eq(parse('45s'), 45, '45s');
  eq(parse('1d2h3m4s'), 93784, 'all units');
  eq(parse('0m'), 0, 'zero');
  eq(parse('90m'), 5400, 'overflowing value');
  eq(parse('007s'), 7, 'leading zeros');
  eq(parse('1d30s'), 86430, 'gap in units');
  for (const bad of ['', '30m1h', '1h1h', 'h', '1.5h', '1 h', '-1h', '1w', '1h30', '1H', ' 1h']) {
    await throwsErr(() => parse(bad), `rejects ${JSON.stringify(bad)}`);
  }
}
