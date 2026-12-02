// Proves that the architecture rules still fire (overview §3, ADR 0001). A rule that silently
// stops matching is worse than no rule, so `pnpm lint` runs this after ESLint:
//   - probes: snippets that must be rejected by a named rule, at a virtual path in a package;
//   - controls: the allowed counterpart of each probe, which must lint clean;
//   - manifests: every package.json lists exactly the workspace edges of the graph;
//   - the native-file scan flags a planted `.c` file and build file;
//   - workflows: actions pinned by commit SHA, no default token permissions.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { GRAPH, dirOf } from '../eslint.config.mjs';
import { findNativeFiles } from './lib/native.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const GRAPH_BY_NAME = 'no-restricted-imports';
const GRAPH_BY_PATH = 'boundaries/dependencies';

/** [what, virtual file, code, rule that must report it] */
const PROBES = [
  [
    'planner imports gateway by name',
    'packages/planner/src/probe.ts',
    "export * from '@memfit/gateway';",
    GRAPH_BY_NAME,
  ],
  [
    'planner imports gateway by path',
    'packages/planner/src/probe.ts',
    "export * from '../../gateway/src/index.ts';",
    GRAPH_BY_PATH,
  ],
  [
    'planner imports gateway dynamically',
    'packages/planner/src/probe.ts',
    "export const load = () => import('@memfit/gateway');",
    'no-restricted-syntax',
  ],
  [
    'planner test imports gateway by name',
    'packages/planner/test/probe.test.ts',
    "export * from '@memfit/gateway';",
    GRAPH_BY_NAME,
  ],
  [
    'planner test imports gateway by path',
    'packages/planner/test/probe.test.ts',
    "export * from '../../gateway/src/index.ts';",
    GRAPH_BY_PATH,
  ],
  [
    'deep import into another package',
    'packages/planner/src/probe.ts',
    "export * from '@memfit/contracts/src/canonical.ts';",
    GRAPH_BY_NAME,
  ],
  [
    'planner imports child_process',
    'packages/planner/src/probe.ts',
    "export { spawn } from 'node:child_process';",
    'no-restricted-imports',
  ],
  [
    'planner imports child_process without the node: prefix',
    'packages/planner/src/probe.ts',
    "export { spawn } from 'child_process';",
    'no-restricted-imports',
  ],
  [
    'planner opens a connection',
    'packages/planner/src/probe.ts',
    "export { request } from 'node:https';",
    'no-restricted-imports',
  ],
  [
    'planner calls fetch',
    'packages/planner/src/probe.ts',
    "export const get = () => fetch('https://example.com');",
    'no-restricted-globals',
  ],
  [
    'a loopback package imports node:https',
    'packages/gateway/src/probe.ts',
    "export { request } from 'node:https';",
    'no-restricted-imports',
  ],
  [
    'FakeEngine makes a request',
    'packages/engine-fake/src/probe.ts',
    "export { request } from 'node:http';",
    'no-restricted-imports',
  ],
  [
    'shell string in a package that may spawn',
    'packages/bench/src/probe.ts',
    "import { exec } from 'node:child_process';\nexport const run = () => exec('ls -l');",
    'no-restricted-syntax',
  ],
  [
    'shell: true in a package that may spawn',
    'packages/bench/src/probe.ts',
    "import { spawn } from 'node:child_process';\nexport const run = () => spawn('ls', ['-l'], { shell: true });",
    'no-restricted-syntax',
  ],
  [
    'shell string in a script',
    'scripts/probe.mjs',
    "import { execSync } from 'node:child_process';\nexecSync('ls -l');",
    'no-restricted-syntax',
  ],
];

/** [what, virtual file, code]: must produce no message at all. */
const CONTROLS = [
  [
    'planner imports its graph edges by name',
    'packages/planner/src/control.ts',
    "export * from '@memfit/results';\nexport * from '@memfit/gguf-meta';\nexport type * from '@memfit/contracts';",
  ],
  [
    'planner imports a graph edge by path',
    'packages/planner/src/control.ts',
    "export * from '../../results/src/index.ts';",
  ],
  [
    'a test imports FakeEngine',
    'packages/planner/test/control.test.ts',
    "export * from '@memfit/engine-fake';\nexport * from '../src/index.ts';",
  ],
  [
    'supervisor imports gateway',
    'packages/supervisor/src/control.ts',
    "export * from '@memfit/gateway';\nexport const load = () => import('@memfit/planner');",
  ],
  [
    'bench spawns with an argv array',
    'packages/bench/src/control.ts',
    "import { spawn } from 'node:child_process';\nexport const run = () => spawn('ls', ['-l']);",
  ],
  [
    'net opens an outbound connection',
    'packages/net/src/control.ts',
    "import { request } from 'node:https';\nexport const call = () => request('https://example.com');\nexport const get = () => fetch('https://example.com');",
  ],
  [
    'gateway creates a loopback server',
    'packages/gateway/src/control.ts',
    "import { createServer } from 'node:http';\nexport const listen = () => createServer().listen(0, '127.0.0.1');",
  ],
  [
    'FakeEngine creates a server',
    'packages/engine-fake/src/control.ts',
    "import { createServer } from 'node:http';\nexport const listen = () => createServer().listen(0, '127.0.0.1');",
  ],
];

/** @type {string[]} */
const errors = [];
let checked = 0;

const eslint = new ESLint({ cwd: repoRoot });
/** @param {string} file @param {string} code */
async function lint(file, code) {
  const [result] = await eslint.lintText(`${code}\n`, { filePath: join(repoRoot, file) });
  return result?.messages ?? [];
}
/** @param {import('eslint').Linter.LintMessage[]} messages */
const describe = (messages) =>
  messages.map((message) => `${message.ruleId ?? 'fatal'}: ${message.message}`).join('; ');

for (const [what, file, code, rule] of PROBES) {
  checked += 1;
  const messages = await lint(file, code);
  if (!messages.some((message) => message.ruleId === rule && message.severity === 2)) {
    errors.push(
      `probe "${what}" was not rejected by ${rule} (got: ${describe(messages) || 'clean'})`,
    );
  }
}

for (const [what, file, code] of CONTROLS) {
  checked += 1;
  const messages = await lint(file, code);
  if (messages.length > 0) errors.push(`control "${what}" was rejected (${describe(messages)})`);
}

// Manifests: a missing edge would force a later story to edit a package.json (a hot file,
// ADR 0009); an extra one would bypass the graph through pnpm's strict node_modules.
const SCOPE = '@memfit/';
/** @param {Record<string, string> | undefined} deps */
const workspaceDeps = (deps) =>
  Object.keys(deps ?? {})
    .filter((dep) => dep.startsWith(SCOPE))
    .map((dep) => dep.slice(SCOPE.length))
    .sort();

for (const [name, edges] of Object.entries(GRAPH)) {
  checked += 1;
  const manifest = JSON.parse(readFileSync(join(repoRoot, dirOf(name), 'package.json'), 'utf8'));
  if (manifest.name !== `${SCOPE}${name}`) {
    errors.push(`${dirOf(name)}/package.json is named ${manifest.name}, not ${SCOPE}${name}`);
  }
  const deps = workspaceDeps(manifest.dependencies);
  if (deps.join() !== [...edges].sort().join()) {
    errors.push(
      `${dirOf(name)}/package.json dependencies [${deps}] differ from the graph [${edges}]`,
    );
  }
  const extraDev = workspaceDeps(manifest.devDependencies).filter((dep) => dep !== 'engine-fake');
  if (extraDev.length > 0) {
    errors.push(`${dirOf(name)}/package.json devDependencies outside the graph: [${extraDev}]`);
  }
}

// Native-file ban: the scan behind scripts/check-native.mjs must see planted files.
checked += 1;
const planted = mkdtempSync(join(tmpdir(), 'memfit-native-'));
try {
  mkdirSync(join(planted, 'src', 'deep'), { recursive: true });
  mkdirSync(join(planted, 'node_modules', 'dep'), { recursive: true });
  for (const file of [
    'src/kernel.c',
    'src/deep/shader.metal',
    'CMakeLists.txt',
    'src/ok.ts',
    'node_modules/dep/addon.cc',
  ]) {
    writeFileSync(join(planted, file), '');
  }
  const found = findNativeFiles(planted).join();
  const expected = ['CMakeLists.txt', 'src/deep/shader.metal', 'src/kernel.c'].join();
  if (found !== expected) errors.push(`native scan found [${found}], expected [${expected}]`);
} finally {
  rmSync(planted, { recursive: true, force: true });
}

// Workflows are hot files that hold release and deploy rights. Each one pins every action by
// commit SHA, drops the default token permissions and states them per job, and never uses a
// trigger that runs a fork's code with secrets.
const PINNED = /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;
for (const name of ['ci', 'results', 'nightly-compat', 'release', 'pages']) {
  checked += 1;
  const file = `.github/workflows/${name}.yml`;
  if (!existsSync(join(repoRoot, file))) {
    errors.push(`${file} is missing`);
    continue;
  }
  const text = readFileSync(join(repoRoot, file), 'utf8');
  const lines = text.split('\n');
  for (const line of lines.filter((line) => /^\s*(- )?uses:/.test(line))) {
    if (!PINNED.test(line)) errors.push(`${file}: not pinned by SHA and version: ${line.trim()}`);
  }
  if (!lines.includes('permissions: {}')) errors.push(`${file}: no top-level "permissions: {}"`);
  const jobs = lines.filter((line) => line.startsWith('    runs-on:')).length;
  const scoped = lines.filter((line) => line === '    permissions:').length;
  if (jobs === 0 || jobs !== scoped) {
    errors.push(`${file}: ${jobs} job(s) but ${scoped} with their own permissions`);
  }
  if (/pull_request_target|workflow_run/.test(text)) {
    errors.push(`${file}: a trigger that runs untrusted code with secrets`);
  }
}

for (const error of errors) console.error(`check-rules: ${error}`);
console.log(`check-rules: ${errors.length === 0 ? 'ok' : 'FAILED'} (${checked} checked)`);
process.exitCode = errors.length === 0 ? 0 : 1;
