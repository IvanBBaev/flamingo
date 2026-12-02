import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-03-resolve-inside',
  title: 'Resolve a relative path without escaping a root',
  category: 'node-io',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['resolveInside'],
  signature: `export function resolveInside(root: string, relative: string): string;`,
  prompt: `Implement \`resolveInside(root, relative)\` with POSIX path rules (use \`node:path\`'s
\`posix\` functions so the result does not depend on the operating system). It does not
touch the file system.

\`root\` is an absolute, normalized POSIX path without a trailing slash, never \`/\` itself.

- If \`relative\` is an absolute path (starts with \`/\`), throw an \`Error\` whose message
  contains the word \`absolute\`.
- Otherwise resolve \`relative\` against \`root\` and normalize it: \`.\` and empty segments
  vanish, \`..\` goes up one level, and the result has no trailing slash. An empty
  \`relative\` resolves to \`root\`.
- If the resolved path is neither \`root\` itself nor inside it (that is, it does not start
  with \`root\` followed by \`/\`), throw an \`Error\` whose message contains the word
  \`outside\`. Only the final resolved path matters: \`a/../../app/x\` under \`/srv/app\` is
  fine because it ends up at \`/srv/app/x\`.
- Otherwise return the resolved path.`,
};

type Resolve = (root: string, relative: string) => string;

function expectError(run: () => unknown, word: string, label: string): void {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Error, `${label}: throws an Error`);
    assert.match(error.message, new RegExp(word), `${label}: message mentions "${word}"`);
    return;
  }
  assert.fail(`${label}: expected an Error`);
}

export function check(mod: CandidateModule): void {
  const resolveInside = fn<Resolve>(mod, 'resolveInside');
  const root = '/srv/app';
  eq(resolveInside(root, 'a/b'), '/srv/app/a/b', 'simple');
  eq(resolveInside(root, 'a/../b'), '/srv/app/b', 'dot-dot inside');
  eq(resolveInside(root, '.'), '/srv/app', 'dot is the root');
  eq(resolveInside(root, ''), '/srv/app', 'empty is the root');
  eq(resolveInside(root, 'a//b/./c/'), '/srv/app/a/b/c', 'normalized');
  eq(resolveInside(root, 'a/../../app/x'), '/srv/app/x', 'leaves and comes back');
  eq(resolveInside(root, '..foo/x'), '/srv/app/..foo/x', 'a name starting with dots');
  expectError(() => resolveInside(root, '/etc/passwd'), 'absolute', 'absolute path');
  expectError(() => resolveInside(root, '..'), 'outside', 'parent');
  expectError(() => resolveInside(root, 'a/../../x'), 'outside', 'sibling');
  expectError(() => resolveInside(root, '../app-data/x'), 'outside', 'shared name prefix');
  expectError(() => resolveInside(root, '../app2'), 'outside', 'shared name prefix, no slash');
  expectError(() => resolveInside(root, '../../../../..'), 'outside', 'far above');
}
