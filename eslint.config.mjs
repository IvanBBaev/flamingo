// Lint rules that carry the architecture (overview §3):
//   1. the package graph: boundaries policies for relative paths, plus an import restriction
//      for `@memfit/<name>` specifiers (boundaries only sees imports it can resolve);
//   2. the network rule: only `net` opens outbound connections; loopback-only packages may
//      use plain `node:http` / `node:net` / `fetch` against the engine or gateway;
//   3. the spawn rule: only the listed packages may import `node:child_process`, and nobody
//      may use a shell string;
//   4. no deep imports into another package.
// The native-file ban (ADR 0001) is scripts/check-native.mjs, run by `pnpm lint`.
// scripts/check-rules.mjs proves on every lint run that each rule still fires.
import boundaries from 'eslint-plugin-boundaries';
import tseslint from 'typescript-eslint';

/**
 * Workspace dependency graph: element -> packages it may import (overview §3).
 * Exported for scripts/check-rules.mjs, which also checks the package manifests against it.
 */
export const GRAPH = {
  contracts: [],
  'host-probe': ['contracts'],
  footprint: ['contracts'],
  recipes: ['contracts'],
  'engine-fake': ['contracts'],
  bench: ['contracts', 'footprint', 'gguf-meta', 'host-probe', 'recipes'],
  'gguf-meta': ['contracts'],
  results: ['contracts'],
  planner: ['contracts', 'gguf-meta', 'results'],
  net: ['contracts'],
  models: ['contracts', 'net', 'gguf-meta'],
  'engine-llama': ['contracts'],
  gateway: ['contracts'],
  supervisor: ['contracts', 'engine-llama', 'gateway', 'planner', 'models'],
  connect: ['contracts'],
  'k2-eval': ['contracts'],
  cli: [
    'contracts',
    'host-probe',
    'footprint',
    'recipes',
    'bench',
    'gguf-meta',
    'results',
    'planner',
    'net',
    'models',
    'engine-llama',
    'gateway',
    'supervisor',
    'connect',
  ],
  site: ['contracts', 'results'],
};

const DIRS = {
  'k2-eval': 'research/k2-eval',
  cli: 'apps/cli',
  site: 'apps/site',
};
export const dirOf = (name) => DIRS[name] ?? `packages/${name}`;

/** Packages that only talk to a local engine or gateway (loopback or UNIX socket). */
const LOOPBACK = [
  'recipes',
  'bench',
  'engine-llama',
  'gateway',
  'supervisor',
  'connect',
  'k2-eval',
];
/** overview §3 rule 4, plus the Keychain `security` CLI (gateway, connect) and the K2 harness. */
const SPAWN = [
  'footprint',
  'host-probe',
  'recipes',
  'engine-llama',
  'supervisor',
  'bench',
  'gateway',
  'connect',
  'k2-eval',
];

const withBare = (mods) => mods.flatMap((mod) => [`node:${mod}`, mod]);
const NET_MESSAGE = 'Outbound connections go through @memfit/net (overview §3 rule 3).';
const LOOPBACK_ONLY = withBare(['https', 'http2', 'tls', 'dgram']);
const ALL_NETWORK = [...withBare(['http', 'net']), ...LOOPBACK_ONLY, 'undici'];
const SPAWN_MODULES = withBare(['child_process']);
const NETWORK_GLOBALS = ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest'].map((name) => ({
  name,
  message: NET_MESSAGE,
}));

const SOURCE = ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts', 'research/*/src/**/*.ts'];
const TESTS = ['**/test/**/*.ts', '**/*.test.ts'];

const DEEP_IMPORT = {
  regex: '^@memfit/[^/]+/.+',
  message: 'Import another package only through its index (overview §3 rule 1).',
};

/** Workspace packages `name` may not import, as a regex alternation. */
function outsideGraph(name, extra = []) {
  const allowed = new Set([name, ...GRAPH[name], ...extra]);
  return Object.keys(GRAPH)
    .filter((other) => !allowed.has(other))
    .join('|');
}

/** Bans `@memfit/<name>` specifiers that are not an edge of the graph. */
function graphPatterns(name, extra = []) {
  const banned = outsideGraph(name, extra);
  if (banned === '') return [DEEP_IMPORT];
  return [
    DEEP_IMPORT,
    {
      regex: `^@memfit/(?:${banned})(?:/|$)`,
      message: `Not an edge of the package graph for ${name} (overview §3 rule 1).`,
    },
  ];
}

/** The same ban for `import()` expressions, which no-restricted-imports does not see. */
function graphSyntax(name, extra = []) {
  const banned = outsideGraph(name, extra);
  if (banned === '') return [];
  return [
    {
      selector: `ImportExpression[source.value=/^@memfit\\/(?:${banned})(?:\\/|$)/]`,
      message: `Not an edge of the package graph for ${name} (overview §3 rule 1).`,
    },
  ];
}

function restrictedImports(name) {
  const paths = [];
  if (name === 'engine-fake') {
    // FakeEngine serves HTTP on loopback; it never makes a request.
    paths.push({
      name: 'node:http',
      allowImportNames: ['createServer', 'Server', 'IncomingMessage', 'ServerResponse'],
      message: 'FakeEngine may only create a server.',
    });
    for (const mod of ALL_NETWORK.filter((mod) => mod !== 'node:http')) {
      paths.push({ name: mod, message: NET_MESSAGE });
    }
  } else if (LOOPBACK.includes(name)) {
    for (const mod of LOOPBACK_ONLY) paths.push({ name: mod, message: NET_MESSAGE });
  } else if (name !== 'net') {
    for (const mod of ALL_NETWORK) paths.push({ name: mod, message: NET_MESSAGE });
  }
  if (!SPAWN.includes(name)) {
    for (const mod of SPAWN_MODULES) {
      paths.push({ name: mod, message: 'Only the packages in overview §3 rule 4 may spawn.' });
    }
  }
  return ['error', { paths, patterns: graphPatterns(name) }];
}

const NO_SHELL = [
  'error',
  {
    selector: 'CallExpression[callee.name=/^exec(Sync)?$/]',
    message: 'Spawn with an argv array (execFile / spawn), never a shell string.',
  },
  {
    selector:
      'CallExpression[callee.property.name=/^exec(Sync)?$/][callee.object.name=/child_process|cp/]',
    message: 'Spawn with an argv array (execFile / spawn), never a shell string.',
  },
  {
    selector: "Property[key.name='shell'][value.value=true]",
    message: 'Spawn with an argv array, never `shell: true`.',
  },
];

function graphPolicies(extraForAll = []) {
  return Object.entries(GRAPH).map(([name, deps]) => ({
    from: { element: { type: name } },
    allow: { to: { element: { types: [name, ...deps, ...extraForAll] } } },
  }));
}

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'packages/contracts/schema/**',
      'results/local/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.{ts,mjs}'],
    plugins: { boundaries },
    settings: {
      'boundaries/elements': Object.keys(GRAPH).map((name) => ({
        type: name,
        pattern: dirOf(name),
      })),
      'boundaries/dependency-nodes': ['import', 'export', 'dynamic-import'],
      'import/resolver': { node: { extensions: ['.ts', '.mjs', '.js', '.json'] } },
    },
  },
  {
    files: SOURCE,
    rules: {
      'boundaries/dependencies': ['error', { default: 'disallow', policies: graphPolicies() }],
    },
  },
  {
    // Tests may also use FakeEngine (a devDependency of every engine consumer).
    files: TESTS,
    rules: {
      'boundaries/dependencies': [
        'error',
        { default: 'disallow', policies: graphPolicies(['engine-fake']) },
      ],
    },
  },
  // Scripts, config and tests outside a package's src/. The per-package blocks below come
  // later and therefore win where they also match.
  {
    files: ['**/*.{ts,mjs}'],
    ignores: SOURCE,
    rules: { 'no-restricted-syntax': NO_SHELL },
  },
  ...Object.keys(GRAPH).map((name) => ({
    files: [`${dirOf(name)}/src/**/*.ts`],
    ignores: TESTS,
    rules: {
      'no-restricted-imports': restrictedImports(name),
      'no-restricted-globals':
        name === 'net' || LOOPBACK.includes(name) ? 'off' : ['error', ...NETWORK_GLOBALS],
      'no-restricted-syntax': [...NO_SHELL, ...graphSyntax(name)],
    },
  })),
  // Tests follow the same graph, plus FakeEngine.
  ...Object.keys(GRAPH).map((name) => ({
    files: [`${dirOf(name)}/test/**/*.ts`, `${dirOf(name)}/**/*.test.ts`],
    rules: {
      'no-restricted-imports': ['error', { patterns: graphPatterns(name, ['engine-fake']) }],
      'no-restricted-syntax': [...NO_SHELL, ...graphSyntax(name, ['engine-fake'])],
    },
  })),
);
