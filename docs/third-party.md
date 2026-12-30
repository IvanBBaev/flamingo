# Third-party software

## Source code in this repository

This repository holds no third-party source code. ADR 0007 allows reuse of code under the
MIT, Apache-2.0 or BSD licences when the original notice is kept in `NOTICE` and the code is
listed here. No code has been reused, so there is no entry.

The packages below are installed by `pnpm install` from `pnpm-lock.yaml`. They are not copied
into the repository. `pnpm --filter @memfit/cli build` puts the code of the runtime
dependency into the built file `dist/memfit.mjs`, which is not tracked by git.

## Runtime dependency

| Package | Version | Licence |
|---|---|---|
| `zod` | 4.6.7 | MIT |

## Direct build and test dependencies

These are the `devDependencies` of the root `package.json`.

| Package | Version | Licence |
|---|---|---|
| `@types/node` | 22.20.5 | MIT |
| `@vitest/coverage-v8` | 5.1.0 | MIT |
| `esbuild` | 0.28.2 | MIT |
| `eslint` | 10.15.0 | MIT |
| `eslint-plugin-boundaries` | 7.4.3 | MIT |
| `fast-check` | 4.10.2 | MIT |
| `prettier` | 3.10.1 | MIT |
| `typescript` | 6.0.3 | Apache-2.0 |
| `typescript-eslint` | 8.72.2 | MIT |
| `vitest` | 5.1.0 | MIT |

## Indirect build and test dependencies

The packages above install these. None is a runtime dependency. The number after each licence
counts package names; a few packages are installed in two versions.

The list was read on an Apple silicon Mac. `@esbuild/darwin-arm64`,
`@rolldown/binding-darwin-arm64`, `lightningcss-darwin-arm64` and `fsevents` are specific to
that platform. Another platform installs its own variants.

### Apache-2.0 (13)

`@eslint/config-array@0.23.7`, `@eslint/config-helpers@0.7.0`, `@eslint/core@1.2.1`,
`@eslint/object-schema@3.0.5`, `@eslint/plugin-kit@0.7.3`, `@humanfs/core@0.19.2`,
`@humanfs/node@0.16.8`, `@humanfs/types@0.15.0`, `@humanwhocodes/module-importer@1.0.1`,
`@humanwhocodes/retry@0.4.3`, `detect-libc@2.1.2`, `eslint-visitor-keys@3.4.3`,
`eslint-visitor-keys@5.0.1`, `expect-type@1.4.0`.

### BSD-2-Clause (7)

`eslint-scope@9.1.2`, `espree@11.2.0`, `esrecurse@4.3.0`, `estraverse@5.3.0`,
`esutils@2.0.3`, `uglify-js@3.19.3`, `uri-js@4.4.1`.

### BSD-3-Clause (3)

`esquery@1.7.0`, `source-map-js@1.2.4`, `source-map@0.6.1`.

### BlueOak-1.0.0 (2)

`@isaacs/nonrecursive-glob-match@1.1.0`, `minimatch@10.2.6`, `minimatch@11.0.9`.

### ISC (6)

`flatted@3.4.4`, `glob-parent@6.0.2`, `isexe@2.0.0`, `picocolors@1.1.1`, `semver@7.8.6`,
`which@2.0.2`.

### MIT (126)

`@babel/helper-string-parser@7.29.15`, `@babel/helper-validator-identifier@7.29.7`,
`@babel/parser@7.29.15`, `@babel/types@7.29.15`, `@bcoe/v8-coverage@1.0.2`,
`@boundaries/config@1.0.2`, `@boundaries/elements@3.3.3`, `@boundaries/policies@1.0.2`,
`@cacheable/memory@2.2.0`, `@cacheable/utils@2.5.0`, `@esbuild/darwin-arm64@0.28.2`,
`@eslint-community/eslint-utils@4.10.1`, `@eslint-community/regexpp@4.12.4`,
`@jridgewell/resolve-uri@3.1.3`, `@jridgewell/sourcemap-codec@1.6.0`,
`@jridgewell/trace-mapping@0.3.31`, `@keyv/bigmap@1.3.1`, `@keyv/serialize@1.1.1`,
`@oxc-project/types@0.160.0`, `@rolldown/binding-darwin-arm64@1.3.4`,
`@rolldown/pluginutils@1.1.1`, `@types/chai@5.2.3`, `@types/deep-eql@4.0.2`,
`@types/esrecurse@4.3.1`, `@types/estree@1.0.11`, `@types/json-schema@7.0.15`,
`@typescript-eslint/eslint-plugin@8.72.2`, `@typescript-eslint/parser@8.72.2`,
`@typescript-eslint/project-service@8.72.2`, `@typescript-eslint/scope-manager@8.72.2`,
`@typescript-eslint/tsconfig-utils@8.72.2`, `@typescript-eslint/type-utils@8.72.2`,
`@typescript-eslint/types@8.72.2`, `@typescript-eslint/typescript-estree@8.72.2`,
`@typescript-eslint/utils@8.72.2`, `@typescript-eslint/visitor-keys@8.72.2`,
`@vitest/istanbul-lib-coverage@2.1.1`, `@vitest/istanbul-lib-report@2.1.1`,
`@vitest/mocker@5.1.0`, `@vitest/spy@5.1.0`, `acorn-jsx@5.3.2`, `acorn@8.19.0`,
`ajv@6.15.0`, `ansi-styles@4.3.0`, `assertion-error@2.0.1`, `ast-v8-to-istanbul@1.0.8`,
`balanced-match@4.0.4`, `brace-expansion@5.1.0`, `cacheable@2.5.0`, `chai@6.3.0`,
`chalk@4.1.2`, `color-convert@2.0.1`, `color-name@1.1.4`, `cross-spawn@7.1.2`,
`debug@3.2.7`, `debug@4.4.3`, `deep-is@0.1.4`, `es-errors@1.3.0`, `es-module-lexer@2.3.2`,
`escape-string-regexp@4.0.0`, `eslint-import-resolver-node@0.3.9`,
`eslint-module-utils@2.14.0`, `estree-walker@3.0.3`, `fast-deep-equal@3.1.3`,
`fast-json-stable-stringify@2.1.0`, `fast-levenshtein@2.0.6`, `fdir@6.5.0`,
`file-entry-cache@11.1.5`, `find-up@5.0.0`, `flat-cache@6.1.23`, `fsevents@2.3.3`,
`function-bind@1.1.2`, `handlebars@4.7.10`, `has-flag@4.0.0`, `hashery@1.5.1`,
`hasown@2.0.4`, `hookified@1.15.1`, `hookified@2.2.0`, `ignore@5.3.2`, `ignore@7.0.17`,
`imurmurhash@0.1.4`, `is-core-module@2.18.0`, `is-extglob@2.1.1`, `is-glob@4.0.3`,
`js-tokens@10.0.2`, `json-schema-traverse@0.4.1`,
`json-stable-stringify-without-jsonify@1.0.1`, `keyv@5.6.0`, `levn@0.4.1`,
`locate-path@6.0.0`, `magic-string@1.4.5`, `magicast@0.5.5`, `minimist@1.2.8`, `ms@2.1.3`,
`nanoid@3.3.20`, `natural-compare@1.4.0`, `neo-async@2.6.2`, `obug@3.0.0`,
`optionator@0.9.4`, `p-limit@3.1.0`, `p-locate@5.0.0`, `path-exists@4.0.0`,
`path-key@3.1.1`, `path-parse@1.0.7`, `picomatch@4.0.7`, `postcss@8.5.34`,
`prelude-ls@1.2.1`, `punycode@2.3.1`, `pure-rand@8.4.2`, `qified@0.10.1`, `resolve@1.22.14`,
`rolldown@1.3.4`, `shebang-command@2.0.0`, `shebang-regex@3.0.0`, `std-env@4.3.0`,
`supports-color@7.2.0`, `supports-preserve-symlinks-flag@1.0.0`, `tinybench@6.2.5`,
`tinyexec@1.4.0`, `tinyglobby@0.2.17`, `tinyrainbow@3.2.0`, `ts-api-utils@2.5.0`,
`type-check@0.4.0`, `undici-types@6.21.0`, `vite@8.4.0`, `why-is-node-running@3.2.1`,
`word-wrap@1.2.5`, `wordwrap@1.0.0`, `yocto-queue@0.1.0`.

### MPL-2.0 (2)

`lightningcss-darwin-arm64@1.33.0`, `lightningcss@1.33.0`.

## How the list is checked

`node scripts/check-licences.mjs` reads `pnpm licenses list --json` and fails on a licence
that ADR 0007 does not allow. It is part of `pnpm gate`. It does not read this file: after a
change of `pnpm-lock.yaml`, compare this file with `pnpm licenses list --json`.

## System tools memfit starts

memfit does not contain or install these tools. It starts the copy that is on the Mac.

| Tool | Source | Used for |
|---|---|---|
| `footprint`, `top`, `ps` | macOS | Memory of the engine processes. `top` also reads their purgeable memory; `ps` also finds other model servers, processes that a stopped bench left behind and the busiest processes |
| `sysctl`, `vm_stat` | macOS | Swap, memory pressure, compressed, wired and available memory, paging, hardware facts, and whether the Mac slept |
| `sw_vers`, `ioreg`, `pmset` | macOS | macOS version, GPU, power source, and the thermal state when `osascript` cannot give it |
| `osascript` | macOS | Thermal state, Low Power Mode and the GPU's memory limit, read with a fixed script (JavaScript for Automation) that controls no other app |
| `caffeinate` | macOS | Keeps the Mac awake during a benchmark run, a matrix and `memfit hold` |
| `security` | macOS | Keeps the gateway token in the Keychain |
| `vmtouch` | installed by the user | Page-cache residency and eviction, locked ballast memory. The ballast can also be held by the user's `llama-server`, see below |

## Engines

memfit contains no engine code (ADR 0001). A recipe starts an engine that the user has
installed or built. The licence is the one the recipe states.

| Recipe | Program | Licence |
|---|---|---|
| `bigmoeonedge` | `bmoe-server` | Apache-2.0 |
| `colibri-metal` | `coli` | Apache-2.0 |
| `llama-cpp-brew` | `llama-server` | MIT |
| `llama-cpp-master` | `llama-server` | MIT |
| `llama-cpp-pr33248` | `llama-server` | MIT |

A benchmark can also start `llama-server` as ballast, to hold memory while another engine is
measured.
