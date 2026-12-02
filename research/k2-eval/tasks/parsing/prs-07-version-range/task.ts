import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'prs-07-version-range',
  title: 'Version range matching',
  category: 'parsing',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['satisfies'],
  signature: 'export function satisfies(version: string, range: string): boolean;',
  prompt: `Implement \`satisfies(version, range)\`, which tells whether a version matches a range.
All inputs are valid; versions are always plain \`X.Y.Z\` (non-negative integers, no
pre-release or build part) and compare numerically part by part.

Range grammar:
- A range is one or more alternatives separated by \`||\` (with optional spaces around it).
  The version matches the range if it matches any alternative.
- An alternative is either \`*\` (matches every version), a hyphen range \`A - B\` (spaces
  around the hyphen are required; means \`>=A <=B\`), or one or more comparators separated by
  whitespace, all of which must hold.
- Comparators (no space between operator and version): \`>=V\`, \`<=V\`, \`>V\`, \`<V\`,
  \`=V\`, a bare \`V\` (same as \`=V\`), \`~V\` and \`^V\`.
- \`~X.Y.Z\` means \`>=X.Y.Z <X.(Y+1).0\`.
- \`^X.Y.Z\` means: if X > 0, \`>=X.Y.Z <(X+1).0.0\`; if X = 0 and Y > 0,
  \`>=0.Y.Z <0.(Y+1).0\`; if X = 0 and Y = 0, \`>=0.0.Z <0.0.(Z+1)\`.`,
};

type Satisfies = (version: string, range: string) => boolean;

const CASES: readonly (readonly [string, string, boolean])[] = [
  ['1.2.3', '1.2.3', true],
  ['1.2.4', '=1.2.3', false],
  ['1.10.0', '>1.9.0', true],
  ['1.9.0', '>1.9.0', false],
  ['1.9.0', '>=1.9.0', true],
  ['2.0.0', '>=1.2.0 <2.0.0', false],
  ['1.99.99', '>=1.2.0 <2.0.0', true],
  ['1.2.0', '<=1.2.0', true],
  ['1.5.0', '^1.2.3', true],
  ['2.0.0', '^1.2.3', false],
  ['1.2.2', '^1.2.3', false],
  ['0.2.9', '^0.2.3', true],
  ['0.3.0', '^0.2.3', false],
  ['0.9.0', '^0.2.3', false],
  ['0.0.3', '^0.0.3', true],
  ['0.0.4', '^0.0.3', false],
  ['1.2.9', '~1.2.3', true],
  ['1.3.0', '~1.2.3', false],
  ['0.1.5', '~0.1.0', true],
  ['3.0.0', '^1.0.0 || ^3.0.0', true],
  ['2.5.0', '^1.0.0 || ^3.0.0', false],
  ['2.5.0', '^1.0.0||>=2.4.0 <2.6.0', true],
  ['7.8.9', '*', true],
  ['1.0.0', '<1.0.0 || *', true],
  ['1.5.0', '1.2.0 - 1.8.0', true],
  ['1.8.0', '1.2.0 - 1.8.0', true],
  ['1.8.1', '1.2.0 - 1.8.0', false],
  ['1.1.9', '1.2.0 - 1.8.0', false],
  ['0.0.9', '0.1.0 - 0.2.0 || 0.0.9', true],
  ['1.2.3', '  >=1.0.0   <1.2.4  ', true],
  ['10.0.0', '>9.10.10', true],
];

export function check(mod: CandidateModule): void {
  const satisfies = fn<Satisfies>(mod, 'satisfies');
  for (const [version, range, expected] of CASES) {
    eq(satisfies(version, range), expected, `${version} in "${range}"`);
  }
}
