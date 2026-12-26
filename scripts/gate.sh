#!/usr/bin/env bash
# The per-merge gate (overview §6). Runs on a hosted runner with no Metal and no model files.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n== gate %s: %s\n' "$1" "$2"; }

step 1 'install (frozen lockfile) and licences'
pnpm install --frozen-lockfile
node scripts/check-licences.mjs

step 2 typecheck
pnpm -r typecheck

step 3 'lint (package graph, network and spawn rules, native-file ban, format)'
pnpm lint

step 4 'test (temporary home directory)'
# No test reads or writes the real ~/.memfit. Corepack keeps its cache, or it would download
# pnpm again into the temporary home.
test_home="$(mktemp -d "${TMPDIR:-/tmp}/memfit-gate-home.XXXXXX")"
trap 'rm -rf "$test_home"' EXIT
COREPACK_HOME="${COREPACK_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/node/corepack}" \
  HOME="$test_home" pnpm -r test
rm -rf "$test_home"

step 5 'build and bundle smoke test'
pnpm -r build
node dist/memfit.mjs --version

step 6 'check committed results'
node scripts/check-results.mjs

step 7 'check recipes and catalogue'
node scripts/check-recipes.mjs

printf '\n== gate: green\n'
