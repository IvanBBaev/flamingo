# Flamingo

Flamingo aims to optimize local inference on Apple silicon so larger language
models can run with less RAM while staying responsive.

The current developer preview provides the `memfit bench` CLI. Use it to compare
memory use, response time and output across configurations. Automatic optimization
is planned.

**Pre-release** · [GPLv3](LICENSE) · [Roadmap](docs/analysis/ROADMAP.md) · [Architecture](docs/architecture/README.md)

The benchmark runner is implemented. Real-engine calibration is still pending.
Treat measurements as experimental. The other commands listed in CLI help, including
`plan` and `doctor`, are placeholders.

## Try the CLI

From the repository root, use Node.js 22.18+ and pnpm 10.34.9. These steps build the
CLI and print its options without downloading a model or starting an engine.

```sh
pnpm install --frozen-lockfile
pnpm --filter @memfit/cli build
node dist/memfit.mjs --version
node dist/memfit.mjs bench --help
```

## Benchmark a local model

On an Apple silicon Mac, put a compatible `llama-server` on your PATH and replace
the example path with a GGUF file you already have. Check the
[Homebrew recipe](recipes/llama-cpp-brew.json) for the supported engine versions.

```sh
node dist/memfit.mjs bench \
  --recipe recipes/llama-cpp-brew.json \
  --model "/path/to/model.gguf" \
  --ctx 32768 \
  --reps 3 \
  --out results/local
```

The recipe tells memfit how to start and probe the engine. The example uses a
32,768-token context and requests three repetitions per workload. Records go to
`results/local/`, which Git ignores. Check run validity before comparing throughput.
See the [measurement review](docs/analysis/measurement-review.md) for known limits
on cold runs and memory sampling.

## Development

Run `pnpm gate` to check dependencies, types, lint, tests, the CLI bundle, results
and recipes. The default checks use a fake engine and require no model files.

- [Engine contract](docs/architecture/engine-contract.md) covers process lifecycle and probes.
- [Recipes](recipes/) define engine-specific commands and endpoints.
- [Data contracts](docs/architecture/data-contracts.md) describe record formats.

## License

memfit is licensed under the [GNU General Public License, version 3 only](LICENSE)
(`GPL-3.0-only`). See [NOTICE](NOTICE) for attribution.
