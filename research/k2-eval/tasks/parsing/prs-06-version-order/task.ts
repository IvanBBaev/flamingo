import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-06-version-order',
  title: 'Version precedence with pre-release tags',
  category: 'parsing',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['compareVersions'],
  signature: 'export function compareVersions(a: string, b: string): -1 | 0 | 1;',
  prompt: `Implement \`compareVersions(a, b)\`, which returns -1 if version \`a\` has lower
precedence than \`b\`, 1 if higher and 0 if equal. Inputs are always valid.

Format: \`MAJOR.MINOR.PATCH\`, optionally followed by \`-PRE\`, optionally followed by
\`+BUILD\`. MAJOR, MINOR and PATCH are non-negative decimal integers. PRE is one or more
identifiers separated by \`.\`; an identifier consists of the characters \`0-9A-Za-z-\`.

Rules:
1. Compare MAJOR, then MINOR, then PATCH as numbers.
2. If they are equal, a version without PRE is higher than one with PRE.
3. If both have PRE, compare identifiers left to right. An identifier of digits only is
   numeric and compares as a number; any other identifier compares as a string by UTF-16
   code units (plain \`<\` on strings). A numeric identifier is lower than a non-numeric one.
4. If all compared identifiers are equal, the version with fewer identifiers is lower.
5. BUILD is ignored completely.`,
};

type Compare = (a: string, b: string) => -1 | 0 | 1;

const ORDERED = [
  '0.9.12',
  '0.10.0',
  '1.0.0-2',
  '1.0.0-10',
  '1.0.0-A',
  '1.0.0-a',
  '1.0.0',
  '2.1.0-dev',
  '2.1.0-dev.3',
  '2.1.0-dev.12',
  '2.1.0-dev.12.1',
  '2.1.0-dev.x',
  '2.1.0-nightly',
  '2.1.0',
  '2.1.1',
  '10.0.0',
];

export function check(mod: CandidateModule): void {
  const compare = fn<Compare>(mod, 'compareVersions');
  for (let i = 0; i < ORDERED.length; i += 1) {
    for (let j = 0; j < ORDERED.length; j += 1) {
      const a = ORDERED[i] ?? '';
      const b = ORDERED[j] ?? '';
      eq(compare(a, b), Math.sign(i - j), `${a} vs ${b}`);
    }
  }
  eq(compare('3.0.0+build.5', '3.0.0+other'), 0, 'build ignored');
  eq(compare('3.0.0-rc.1+b1', '3.0.0-rc.1'), 0, 'build ignored after pre-release');
  eq(compare('1.2.3', '1.2.3'), 0, 'equal');
}
