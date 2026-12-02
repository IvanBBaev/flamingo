import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-01-format-bytes',
  title: 'Human-readable binary byte sizes',
  category: 'numeric',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['formatBytes'],
  signature: 'export function formatBytes(bytes: number): string;',
  prompt: `Implement \`formatBytes(bytes)\` for a non-negative safe integer \`bytes\`, using the units
\`B\`, \`KiB\`, \`MiB\`, \`GiB\`, \`TiB\`, \`PiB\` (each 1024 times the previous).

- Below 1024 the result is the integer and \`B\`, e.g. \`'0 B'\`, \`'1023 B'\`.
- Otherwise pick the largest unit (at most \`PiB\`) that is not larger than \`bytes\`, divide, and
  round to one decimal place with \`Math.round(value * 10) / 10\`.
- If that rounding produces exactly 1024 and a larger unit exists, use the next unit instead,
  which shows as \`1\` (so \`1048575\` is \`'1 MiB'\`, not \`'1024 KiB'\`).
- Print the number without a trailing \`.0\`, then one space, then the unit: \`'1.5 KiB'\`,
  \`'10 KiB'\`, \`'2048 PiB'\`.`,
};

type Format = (bytes: number) => string;

export function check(mod: CandidateModule): void {
  const formatBytes = fn<Format>(mod, 'formatBytes');
  const KiB = 1024;
  const MiB = KiB * 1024;
  const GiB = MiB * 1024;
  const TiB = GiB * 1024;
  const PiB = TiB * 1024;
  const cases: [number, string][] = [
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
    [1024, '1 KiB'],
    [1536, '1.5 KiB'],
    [1126, '1.1 KiB'],
    [10239, '10 KiB'],
    [MiB - 1, '1 MiB'],
    [MiB - 52, '1023.9 KiB'],
    [5 * MiB + 300 * KiB, '5.3 MiB'],
    [GiB - 1, '1 GiB'],
    [TiB * 1.25, '1.3 TiB'],
    [PiB - 1, '1 PiB'],
    [5 * PiB, '5 PiB'],
    [2048 * PiB, '2048 PiB'],
  ];
  for (const [bytes, expected] of cases) eq(formatBytes(bytes), expected, String(bytes));
}
